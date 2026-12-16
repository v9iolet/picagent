import { studioJob, submit } from "../queue/studio-jobs.js";
import { summarizeViralRun } from "./settle.js";
import { defaultReconcileAgeMs, isTransientError, type QueueJobPayload } from "../queue/runtime.js";
import { getCurrentActor, isWorkspaceContextEnforced, runWithOwnerUserId, runWithRequestActor } from "../auth/request-actor.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import type { ProductCardSnapshot } from "@picagent/shared/product-card";
import { parseViralPlatformRatio } from "@picagent/shared/viral-video";
import { asRecord, now } from "../api-response.js";
import { SettingsError } from "../model-settings.js";
import type { PromptTemplateRuntime } from "../prompt-library.js";
import type { ViralVersion, ViralVideoRepository } from "../repositories/viral-video-repository.js";
import type { StudioDependencies } from "../app-dependencies.js";
import type { StudioJobs } from "../queue/studio-jobs.js";
import type { PipelineRepository } from "../types.js";
import type { createModelResolvers } from "../services/model-resolvers.js";
import { BatchError, requiredObject, videoChannel } from "./batch-input.js";
import {
  appendHookVideoReference, assembleViralVideoScriptPrompt, hasHookVideoReference,
  parseViralVideoScriptPlan, type ViralScriptInput,
} from "./scripting.js";

function manualLeaseRemaining(jobKey: string) {
  return Number(jobKey.split(":")[1]) + 180_000 - Date.now();
}

const MAX_QUERY_ATTEMPTS = 6;
const MAX_DOWNLOAD_ATTEMPTS = 3;
const transientCodes = new Set(["VIDEO_PROVIDER_TIMEOUT", "fail_to_fetch_task", "ECONNRESET", "ETIMEDOUT",
  "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

async function encodeInlineImage(bytes: Buffer, contentType: string) {
  if (bytes.length > 200_000) {
    try {
      const compressed = await sharp(bytes).rotate()
        .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 88, mozjpeg: true }).toBuffer();
      if (compressed.length < bytes.length) return `data:image/jpeg;base64,${compressed.toString("base64")}`;
    } catch {
      // Conversion is optional. Preserve the original reference if decoding fails.
    }
  }
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}

function transientVideoError(error: unknown) {
  const { code, status, cause } = asRecord(error);
  if (typeof code === "string" && /^(UNSAFE_|INVALID_|input_|content_|VIDEO_DOWNLOAD_TOO_LARGE|VIDEO_REDIRECT_LIMIT_EXCEEDED)/.test(code)) return false;
  if (transientCodes.has(String(code)) || transientCodes.has(String(asRecord(cause).code))) return true;
  return status === 408 || status === 429 || (typeof status === "number" && status >= 500 && status < 600) ||
    (error instanceof Error && (error.name === "TimeoutError" || (!cause && error.message === "fetch failed")));
}

export function createViralPipeline(s: {
  deps: StudioDependencies;
  jobs: StudioJobs;
  viralVideoRepository: ViralVideoRepository;
  pipelineRepository: PipelineRepository;
  resolveVision: ReturnType<typeof createModelResolvers>["resolveVision"];
}) {
  const { deps, viralVideoRepository: repo, pipelineRepository: runs } = s;
  const { storage } = deps;
  const timeout = deps.videoTaskTimeoutMs ?? 90 * 60_000;
  const configuredInterval = deps.videoPollIntervalMs ?? 12_000;
  // Preserve a final query when the configured interval exceeds the entire window.
  const interval = configuredInterval < timeout ? configuredInterval : Math.max(1, Math.floor(timeout / 3));

  const summarize = (suiteId: string) => summarizeViralRun(suiteId, repo, runs);

  async function failVersion(v: ViralVersion, error: unknown) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "VIDEO_GENERATION_FAILED";
    await repo.finishVersion({ ...v, status: "failed", errorCode: code, errorMessage: error instanceof Error ? error.message : "视频生成失败", completedAt: now() }, v.status);
    await summarize(v.suiteId);
  }

  async function version(data: QueueJobPayload) {
    if (!data.suiteId || !data.jobId || !data.versionId ||
        (await deps.repository.getSuite(data.suiteId))?.origin !== "viral_video") return;
    return (await repo.listVersions(data.jobId)).find(v => v.id === data.versionId && v.suiteId === data.suiteId);
  }

  // The cursor is durable across API/worker restarts. Each hop gets a fresh
  // BullMQ jobId (completed jobs are retained), with a consecutive error count.
  async function schedule(v: ViralVersion, previous: string | null, delayMs: number, failures = 0) {
    const job = studioJob("video-poll", "viral-poll", v.taskId, v.suiteId, v.id);
    const key = `viral-poll:${v.id}:${randomUUID()}:${failures}`;
    job.data.idempotencyKey = key;
    if (!await repo.changePollKey(v.id, previous, key)) return;
    try {
      await s.jobs.queue.enqueueDelayed(job.queue, job.name, job.data, delayMs);
    } catch (cause) {
      // Restore the active cursor for a BullMQ retry. An ambiguous add is safe:
      // a stale job cannot claim the new cursor.
      if (previous) await repo.changePollKey(v.id, key, previous);
      throw Object.assign(new Error("POLL_ENQUEUE_FAILED", { cause }), { status: 503 });
    }
  }

  async function recover(v: ViralVersion, delayMs = 0) {
    const key = await repo.pollKey(v.id);
    const jobKey = key?.replace(/^active:/, "");
    const state = jobKey && await s.jobs.queue.jobState("video-poll", jobKey);
    if (state === "pending") return;
    // BullMQ retains terminal jobs and silently ignores adds with the same id.
    const remaining = jobKey?.startsWith("manual:") ? manualLeaseRemaining(jobKey) : 0;
    if (jobKey && state === "missing" && remaining > 0) {
      // Another API instance may still be servicing the synchronous request.
      // Reuse its key and allow the normal poll lock window before taking over.
      const job = studioJob("video-poll", "viral-poll", v.taskId, v.suiteId, v.id);
      job.data.idempotencyKey = jobKey;
      await s.jobs.queue.enqueueDelayed(job.queue, job.name, job.data, remaining);
      return;
    }
    await schedule(v, key, delayMs);
  }

  async function poll(v: ViralVersion, active: string, failures: number) {
    const deadline = Date.parse(v.submittedAt ?? "") + timeout;
    const expired = () => new BatchError("VIDEO_TASK_TIMEOUT", "视频任务超时，请重试");
    if (!(Date.now() < deadline)) return failVersion(v, expired());
    const provider = deps.videoProvider;
    let channel;
    try {
      channel = v.channelSnapshot && v.modelId && await deps.modelSettings?.resolve("video", {
        channelId: String(v.channelSnapshot.channelId), modelId: v.modelId,
      });
    } catch (error) {
      if (error instanceof SettingsError) return failVersion(v, error);
      throw error;
    }
    if (!provider || !channel || channel.source.baseUrl !== v.channelSnapshot?.baseUrl) {
      return failVersion(v, new BatchError("VIDEO_MODEL_NOT_CONFIGURED", "任务原视频渠道不可用"));
    }
    const request = { channel, providerTaskId: v.providerTaskId! };
    const signal = AbortSignal.timeout(Math.max(0, deadline - Date.now()));
    let result;
    try {
      result = await provider.queryTask({ ...request, signal });
    } catch (err) {
      const remaining = deadline - Date.now();
      if (remaining <= 0 || signal.aborted) return failVersion(v, expired());
      if (!transientVideoError(err) || failures + 1 >= MAX_QUERY_ATTEMPTS) return failVersion(v, err);
      return schedule(v, active, Math.min(interval, remaining), failures + 1);
    }
    if (result.status === "pending") {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return failVersion(v, expired());
      return schedule(v, active, Math.min(interval, remaining));
    }
    if (result.status === "failed") {
      return failVersion(v, new BatchError(result.errorCode ?? "VIDEO_GENERATION_FAILED", result.errorMessage ?? "上游视频生成失败"));
    }
    // Download has its own timeout. Do not re-query or discard a completed
    // render because the polling deadline passed during transfer.
    const key = `viral-videos/${v.suiteId}/${v.taskId}/v${v.versionNo}.mp4`;
    let file;
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          file = await provider.downloadVideo({ ...request, downloadUrl: result.downloadUrl });
          break;
        } catch (err) {
          if (attempt >= MAX_DOWNLOAD_ATTEMPTS || !transientVideoError(err)) throw err;
        }
      }
      await storage.put({ key, bytes: file.bytes, contentType: file.mimeType });
    } catch (err) {
      return failVersion(v, err);
    }
    await repo.finishVersion({ ...v, status: "completed", videoObjectKey: key, mimeType: file.mimeType,
      byteSize: file.bytes.length, completedAt: now() });
    await summarize(v.suiteId);
  }

  s.jobs.register("viral-poll", async data => {
    const v = await version(data);
    if (!v) return;
    if (v.status !== "running" || !v.providerTaskId?.trim()) return summarize(v.suiteId);
    const active = "active:" + data.idempotencyKey;
    // A manual lease is now expired and refresh may race the takeover.
    // Switch to a normal queue cursor by CAS before querying or downloading.
    if (data.idempotencyKey.startsWith("manual:")) return schedule(v, active, 0);
    // A stalled job may be redelivered with its original id.
    if (!await repo.changePollKey(v.id, data.idempotencyKey, active) && await repo.pollKey(v.id) !== active) return;
    await poll(v, active, Number(data.idempotencyKey.split(":").at(-1)));
  }, "video-poll");

  async function signed(key: string) {
    const url = await storage.publicMediaUrl(key, 3600);
    if (!url?.startsWith("https://")) throw new BatchError("PUBLIC_MEDIA_URL_REQUIRED", "无法生成公网 HTTPS 直链");
    return url;
  }
  async function persistSubmission(v: ViralVersion) {
    // Once accepted, retry only the database write, never the paid request.
    for (let attempt = 0; ; attempt++) {
      try {
        await repo.markSubmitted(v);
        return;
      } catch (error) {
        if (attempt >= 3) throw error;
        await delay(100 * 2 ** attempt);
      }
    }
  }

  const submissionJob = (v: ViralVersion) => studioJob("video-submit", "viral-submit", v.taskId, v.suiteId, v.id);
  const enqueue = (v: ViralVersion) => submit(s.jobs.queue, submissionJob(v));
  const receiptKey = (v: ViralVersion) => `viral-videos/${v.suiteId}/${v.taskId}/v${v.versionNo}.submission.json`;
  const unknownSubmission = () => new BatchError("VIDEO_SUBMISSION_UNKNOWN", "上次提交结果未知，请核对上游任务");

  async function readReceipt(v: ViralVersion): Promise<ViralVersion | null> {
    const saved = await storage.get(receiptKey(v)).catch(error => {
      if (error instanceof Error && error.message === "OBJECT_NOT_FOUND") return null;
      throw error;
    });
    if (!saved) return null;
    let receipt;
    try {
      receipt = JSON.parse(saved.bytes.toString("utf8"));
    } catch {
      return null;
    }
    if (typeof receipt?.providerTaskId !== "string" || !receipt.providerTaskId.trim()) return null;
    const { providerTaskId, renderedPrompt, modelId, channelSnapshot, submittedAt } = receipt;
    return { ...v, status: "running", providerTaskId, renderedPrompt, modelId, channelSnapshot, submittedAt };
  }

  async function resume(v: ViralVersion) {
    if (v.status === "running" && v.providerTaskId?.trim()) return recover(v);
    if (v.status !== "pending" || await s.jobs.queue.hasPendingJob("video-submit", submissionJob(v).data.idempotencyKey)) return;
    // Only claimed submissions are returned here. A storage outage must never
    // be interpreted as proof that the provider did not accept the request.
    let saved;
    for (let attempt = 0; ; attempt++) {
      try {
        saved = await readReceipt(v);
        break;
      } catch (err) {
        if (attempt >= 2 || !isTransientError(err)) throw err;
        await delay(100 * 2 ** attempt);
      }
    }
    if (!saved) {
      const cutoff = Date.now() - (s.jobs.queue.maxAgeMs ?? defaultReconcileAgeMs);
      if (Date.parse(v.createdAt ?? "") < cutoff) await failVersion(v, unknownSubmission());
      return;
    }
    await persistSubmission(saved);
    await schedule(saved, null, 0);
    await storage.delete(receiptKey(v)).catch(() => {});
  }

  s.jobs.register("viral-submit", async (data, attempt) => {
    const v = await version(data);
    if (!v) return;
    // A crash between writing the provider id and scheduling the first poll
    // needs only the missing poll, even if this submit is redelivered.
    if (v.status === "running" && v.providerTaskId?.trim()) return recover(v, interval);
    if (v.status !== "pending") return summarize(v.suiteId);
    const receipt = receiptKey(v);
    let submitted: ViralVersion;
    const claimed = await repo.claimSubmission(v.id, true);
    let sent = false;
    try {
      if (!claimed) {
        // A durable fallback receipt is written only during a database outage.
        // Without a receipt the outcome is ambiguous; never resubmit.
        const saved = await readReceipt(v);
        if (!saved) throw unknownSubmission();
        submitted = saved;
      } else {
        const batch = await repo.getBatch(v.suiteId);
        if (!batch) throw new BatchError("NOT_FOUND", "批次不存在");
        const channel = await videoChannel(s, batch, v);
        const keys = (await repo.listProductImages(v.suiteId)).map(image => image.objectKey);
        if (batch.creatorSnapshot) keys.push(String(batch.creatorSnapshot.objectKey));
        const images = await Promise.all(keys.map(async key => {
          if (storage.hasPublicMediaUrl()) return signed(key);
          const { contentType, bytes } = await requiredObject(storage, key);
          return encodeInlineImage(bytes, contentType);
        }));
        const hook = batch.hookSnapshot;
        const video = hook?.videoObjectKey ? await signed(String(hook.videoObjectKey)) : hook?.externalVideoUrl;
        // Frozen versions include manual edits and retries. Submit their exact text.
        if (video && !hasHookVideoReference(v.videoPrompt)) {
          console.warn("[viral-video] 已保存的提示词缺少钩子视频引用，按原文提交", { suiteId: v.suiteId, versionId: v.id });
        }
        sent = true;
        const result = await deps.videoProvider!.submitTask({ channel, images, videos: video ? [String(video)] : [],
          durationSeconds: v.durationSeconds!, resolution: v.resolution!, aspectRatio: v.aspectRatio!, prompt: v.videoPrompt });
        submitted = { ...v, status: "running", providerTaskId: result.providerTaskId, renderedPrompt: result.renderedPrompt,
          modelId: channel.model, channelSnapshot: { ...channel.source }, submittedAt: now() };
      }
    } catch (err) {
      // An ambiguous network timeout after sending could already be billable.
      const status = asRecord(err).status;
      // Keep the claim for startup reconciliation even after the final read retry.
      if (!claimed && isTransientError(err)) throw err;
      if (!attempt.last && isTransientError(err) && (!sent || status === 429 || status === 503)) {
        if (claimed) await repo.claimSubmission(v.id, false);
        throw err;
      }
      return failVersion(v, err);
    }
    try {
      await persistSubmission(submitted);
    } catch (cause) {
      const { providerTaskId, renderedPrompt, modelId, channelSnapshot, submittedAt } = submitted;
      await storage.put({ key: receipt, bytes: Buffer.from(JSON.stringify({
        status: "running", providerTaskId, renderedPrompt, modelId, channelSnapshot, submittedAt,
      })), contentType: "application/json" });
      throw Object.assign(new Error("VIDEO_SUBMISSION_WRITE_FAILED", { cause }), { status: 503 });
    }
    if (!claimed) await storage.delete(receipt).catch(() => {});
    await schedule(submitted, null, interval);
  }, "video-submit");

  const startScript = s.jobs.pipeline("viral-script", async (run, last) => {
    const batch = await repo.getBatch(run.suiteId);
    if (!batch) return;
    if (!batch.planSnapshot) {
      try {
        const prompts = deps.promptRepository;
        const vision = (getCurrentActor().kind === "offline_test" ? deps.llmClient : undefined) ?? await s.resolveVision();
        if (!vision || !prompts) throw new BatchError("VIRAL_SCRIPT_UNAVAILABLE", "编剧模型或模板库不可用");
        const inputSnapshot = typeof run.config.videoResolution === "string"
          ? { ...batch.inputSnapshot, resolution: run.config.videoResolution } : batch.inputSnapshot;
        const input = inputSnapshot as unknown as ViralScriptInput;
        const ruleCodes = Object.entries(input.viralTypes ?? {}).filter(([, count]) => count > 0).map(([code]) => "viral-video.rule." + code);
        async function templates(stage: "viral_video_script" | "viral_video_type_rule", codes: string[]) {
          const published = await prompts!.listPublished(stage);
          return Promise.all(codes.map(async code => {
            const ref = published.find(row => row.code === code);
            const template = ref && await prompts!.getPublishedVersion(ref.templateVersionId, stage);
            if (!template) throw new BatchError("PROMPT_TEMPLATE_NOT_FOUND", "缺少已发布的编剧模板，请检查模板配置");
            return template;
          }));
        }
        const [[template], rules] = await Promise.all([templates("viral_video_script", ["viral-video.script-plan"]), templates("viral_video_type_rule", ruleCodes)]);
        const hook = batch.hookSnapshot;
        const hasHookVideo = !!(hook?.videoObjectKey || hook?.externalVideoUrl);
        const prompt = assembleViralVideoScriptPrompt(template, rules, { ...input,
          productCardSnapshot: batch.productCardSnapshot as unknown as ProductCardSnapshot | null,
          creator: batch.creatorSnapshot && { profileSummary: String(batch.creatorSnapshot.profileSummary) },
          hook: hook && { name: String(hook.name), intro: String(hook.intro), hasVideo: hasHookVideo } });
        const refs = (await repo.listProductImages(batch.suiteId)).map(i => ({ id: i.id, key: i.thumbnailObjectKey }));
        if (batch.creatorSnapshot) refs.push({ id: String(batch.creatorSnapshot.id), key: String(batch.creatorSnapshot.thumbnailObjectKey ?? batch.creatorSnapshot.objectKey) });
        const visionImages = await Promise.all(refs.map(async ({ id, key }) => {
          const { bytes, contentType } = await requiredObject(storage, key);
          return { id, bytes, mimeType: contentType, sourceKind: "original" as const, sourceVersionId: null };
        }));
        const output = await vision.generatePlan({ flow: "viral-video-script", templateVersionId: template.templateVersionId, templateBody: prompt.systemPrompt, userPrompt: prompt.userPrompt,
          inputImageIds: refs.map(i => i.id), visionImages, chunks: [], baseVersionIds: [], humanInput: {}, dynamicInput: {} });
        const decoded: unknown = typeof output === "string" ? JSON.parse(output) : output;
        const initialName = typeof run.config.initialName === "string" ? run.config.initialName : undefined;
        const plan = parseViralVideoScriptPlan(decoded, { ...prompt, needPostCopy: input.needPostCopy, productCardName: initialName });
        if (hasHookVideo) {
          for (const item of plan.items) {
            if (hasHookVideoReference(item.videoPrompt)) continue;
            item.videoPrompt = appendHookVideoReference(item.videoPrompt);
            console.warn("[viral-video] 已补齐编剧遗漏的钩子视频引用", { suiteId: batch.suiteId, slotIndex: item.slotIndex });
          }
        }
        const snapshot = ({ code, templateVersionId, versionNo, sourceSha256 }: PromptTemplateRuntime) => ({ code, templateVersionId, versionNo, sourceSha256 });
        const cards = plan.items.map(item => {
          const { slotIndex, videoPrompt, ...content } = item;
          const task = { ...content, id: randomUUID(), suiteId: batch.suiteId, ordinal: slotIndex + 1 };
          const version: ViralVersion = { id: randomUUID(), taskId: task.id, suiteId: batch.suiteId, versionNo: 1, status: "pending", videoPrompt,
            modelId: run.config.videoModel as string, channelSnapshot: run.config.videoChannel as Record<string, unknown>,
            durationSeconds: input.durationSeconds, resolution: input.resolution, aspectRatio: parseViralPlatformRatio(input.platformRatio)!.aspectRatio,
            promptTemplateSnapshot: { ...snapshot(template), rules: rules.map(snapshot) }, inputSnapshot };
          return { task, version };
        });
        const proposedTitle = asRecord(decoded).batchTitle;
        const title = initialName !== undefined && typeof proposedTitle === "string" && proposedTitle.trim() ? plan.batchTitle : null;
        if (!await repo.savePlan(batch.suiteId, plan, cards, { run, title, suites: deps.repository, pipelines: runs })) return;
      } catch (err) {
        if (!last && isTransientError(err)) throw err;
        await runs.updateRun(run.id, { status: "failed", errorCode: err instanceof BatchError ? err.code : "VIRAL_SCRIPT_FAILED",
          errorMessage: err instanceof BatchError ? err.message :
            err instanceof SyntaxError || (err instanceof Error && err.message === "INVALID_VIRAL_SCRIPT_PLAN")
              ? "编剧返回的分镜格式不正确，请重试" : "编剧服务暂时不可用，请稍后重试", completedAt: now() }, run);
      }
    }
    // Replaying after a partial fan-out reuses the persisted plan and job ids.
    for (const task of await repo.listTasks(run.suiteId)) {
      const [v] = await repo.listVersions(task.id);
      if (v?.status !== "pending") continue;
      try {
        await enqueue(v);
      } catch (cause) {
        if (!last) throw Object.assign(new Error("VIDEO_ENQUEUE_FAILED", { cause }), { status: 503 });
        await failVersion(v, new BatchError("VIDEO_ENQUEUE_FAILED", "视频任务入队失败，请重试"));
      }
    }
  });

  return {
    enqueue, startScript,
    async sync(v: ViralVersion) {
      await schedule(v, null, 0);
    },
    async refresh(v: ViralVersion) {
      const previous = await repo.pollKey(v.id);
      const lockedJob = previous?.startsWith("active:") ? previous.slice("active:".length) : null;
      const locked = lockedJob?.startsWith("manual:")
        ? manualLeaseRemaining(lockedJob) > 0
        : lockedJob && await s.jobs.queue.hasPendingJob("video-poll", lockedJob);
      const active = `active:manual:${Date.now()}:${randomUUID()}:0`;
      if (locked || !await repo.changePollKey(v.id, previous, active)) {
        throw new BatchError("INVALID_VIDEO_SYNC", "当前版本正在同步", 409);
      }
      try {
        await poll(v, active, 0);
      } catch (err) {
        await schedule(v, active, interval);
        throw err;
      }
      return (await repo.listVersions(v.taskId)).find(row => row.id === v.id);
    },
    async resumeInFlightViralVideoTasks() {
      for (const v of await repo.listInFlightVersions(deps.repository, true)) {
        if (v.ownerUserId) await runWithOwnerUserId(v.ownerUserId, () => resume(v));
        else if (!deps.authService && !isWorkspaceContextEnforced()) {
          await runWithRequestActor({ kind: "offline_test" }, () => resume(v));
        }
      }
    },
  };
}
