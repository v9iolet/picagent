import { AsyncLocalStorage } from "node:async_hooks";
import { getCurrentActor, runAsWorkspaceOwner, runWithOwnerUserId, runWithRequestActor } from "../auth/request-actor.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import type { ProductCardSnapshot } from "@picagent/shared/product-card";
import { parseViralPlatformRatio } from "@picagent/shared/viral-video";
import { asRecord, now } from "../api-response.js";
import type { PromptTemplateRuntime } from "../prompt-library.js";
import type { ViralBatch, ViralVersion } from "../repositories/viral-video-repository.js";
import type { StudioServices } from "../services/studio-services.js";
import type { SuitePipelineRun, VideoChannel } from "../types.js";
import { BatchError, requiredObject } from "./batch-input.js";
import { assembleViralVideoScriptPrompt, parseViralVideoScriptPlan, type ViralScriptInput } from "./scripting.js";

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

export function createViralPipeline(s: StudioServices) {
  const { deps, viralVideoRepository: repo, pipelineRepository: runs } = s;
  const { storage } = deps;
  const controller = new AbortController();
  const active = new Set<string>();
  const jobs = new Set<Promise<void>>();
  const queue: Array<() => Promise<void>> = [];
  let submitting = 0;
  const limit = Math.max(1, Math.floor(deps.videoGenerationConcurrency ?? 2));
  const timeout = deps.videoTaskTimeoutMs ?? 90 * 60_000;
  const interval = deps.videoPollIntervalMs ?? 12_000;

  function background(job: Promise<void>) {
    jobs.add(job);
    void job.catch(() => console.error("爆款视频后台任务状态写入失败")).finally(() => jobs.delete(job));
  }

  async function summarize(suiteId: string) {
    const run = await runs.getLatestRun(suiteId);
    if (!run) return;
    const tasks = await repo.listTasks(suiteId);
    const versions = await Promise.all(tasks.map(t => repo.listVersions(t.id)));
    if (!tasks.length || versions.flat().some(v => v.status === "pending" || v.status === "running")) return;
    const success = versions.filter(rows => rows.some(v => v.status === "completed")).length;
    const status = success === tasks.length ? "completed" : success ? "partial_failed" : "failed";
    await runs.updateRun(run.id, { status, currentPhase: status === "completed" ? "done" : "video_generating",
      completedAt: now(), errorCode: success === tasks.length ? null : "VIDEO_GENERATION_FAILED",
      errorMessage: success === tasks.length ? null : "部分或全部任务生成失败，请查看任务卡" }, run);
  }

  async function failVersion(v: ViralVersion, error: unknown) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "VIDEO_GENERATION_FAILED";
    await repo.finishVersion({ ...v, status: "failed", errorCode: code, errorMessage: error instanceof Error ? error.message : "视频生成失败", completedAt: now() });
    await summarize(v.suiteId);
  }

  async function poll(v: ViralVersion, channel?: VideoChannel, immediate = false) {
    let downloading = false;
    const recovering = !channel;
    const deadline = Date.parse(v.submittedAt ?? "") + timeout;
    const remaining = Math.max(0, deadline - Date.now()) || 0;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(remaining)]);
    const expired = () => new BatchError("VIDEO_TASK_TIMEOUT", "视频任务超时，请重试");
    try {
      if (!remaining) throw expired();
      if (!channel && v.channelSnapshot && v.modelId) {
        channel = await deps.modelSettings?.resolve("video", { channelId: String(v.channelSnapshot.channelId), modelId: v.modelId }) ?? undefined;
        if (channel?.source.baseUrl !== v.channelSnapshot.baseUrl) channel = undefined;
      }
      if (!channel || !deps.videoProvider) throw new BatchError("VIDEO_MODEL_NOT_CONFIGURED", "任务原视频渠道不可用");
      const request = { channel, providerTaskId: v.providerTaskId!, signal };
      const provider = deps.videoProvider;
      const wait = (ms: number) => delay(Math.max(0, ms), undefined, { ref: false, signal });
      async function readWithRetry<T>(read: () => Promise<T>, maxAttempts: number): Promise<T> {
        for (let attempt = 1; ; attempt++) {
          (downloading ? controller.signal : signal).throwIfAborted();
          if (!downloading && Date.now() >= deadline) throw expired();
          try { return await read(); }
          catch (err) {
            if (attempt >= maxAttempts || !transientVideoError(err)) throw err;
            if (downloading) await delay(interval, undefined, { ref: false, signal: controller.signal });
            else await wait(Math.min(interval, (deadline - Date.now()) / 2));
          }
        }
      }

      if (!recovering && !immediate && deadline - Date.now() > interval) await wait(interval);
      let lastQuery = false;
      while (!signal.aborted && Date.now() < deadline) {
        const result = await readWithRetry(() => provider.queryTask(request), MAX_QUERY_ATTEMPTS);
        signal.throwIfAborted();
        if (result.status === "pending") {
          const left = deadline - Date.now();
          // Reserve time for one last query if the next full interval would cross the deadline.
          if (lastQuery) {
            await wait(left);
            break;
          }
          lastQuery = left <= interval;
          await wait(lastQuery ? left / 2 : interval);
          continue;
        }
        if (result.status === "failed") throw new BatchError(result.errorCode ?? "VIDEO_GENERATION_FAILED", result.errorMessage ?? "上游视频生成失败");
        downloading = true;
        const { bytes, mimeType } = await readWithRetry(
          () => provider.downloadVideo({ ...request, signal: controller.signal, downloadUrl: result.downloadUrl }), MAX_DOWNLOAD_ATTEMPTS);
        controller.signal.throwIfAborted();
        const key = `viral-videos/${v.suiteId}/${v.taskId}/v${v.versionNo}.mp4`;
        await storage.put({ key, bytes, contentType: mimeType });
        await repo.finishVersion({ ...v, status: "completed", videoObjectKey: key, mimeType, byteSize: bytes.length, completedAt: now() });
        await summarize(v.suiteId);
        return;
      }
      throw expired();
    } catch (err) {
      if (!controller.signal.aborted) await failVersion(v, !downloading && (Date.now() >= deadline || signal.aborted) ? expired() : err);
    }
  }

  function attach(v: ViralVersion, channel?: VideoChannel, immediate = false) {
    const attempt = v.id + "/" + v.submittedAt;
    if (controller.signal.aborted || active.has(attempt)) return;
    active.add(attempt);
    background(poll(v, channel, immediate).finally(() => active.delete(attempt)));
  }
  async function signed(key: string) {
    const url = await storage.publicMediaUrl(key, 3600);
    if (!url?.startsWith("https://")) throw new BatchError("PUBLIC_MEDIA_URL_REQUIRED", "无法生成公网 HTTPS 直链");
    return url;
  }
  async function submit(batch: ViralBatch, v: ViralVersion, channel: VideoChannel) {
    let submitted: ViralVersion;
    try {
      const keys = (await repo.listProductImages(v.suiteId)).map(image => image.objectKey);
      if (batch.creatorSnapshot) keys.push(String(batch.creatorSnapshot.objectKey));
      const images = await Promise.all(keys.map(async key => {
        if (storage.hasPublicMediaUrl()) return signed(key);
        const { contentType, bytes } = await requiredObject(storage, key);
        return encodeInlineImage(bytes, contentType);
      }));
      const hook = batch.hookSnapshot;
      const video = hook?.videoObjectKey ? await signed(String(hook.videoObjectKey)) : hook?.externalVideoUrl;
      const result = await deps.videoProvider!.submitTask({ channel, images, videos: video ? [String(video)] : [],
        durationSeconds: v.durationSeconds!, resolution: v.resolution!, aspectRatio: v.aspectRatio!, prompt: v.videoPrompt });
      submitted = { ...v, status: "running", providerTaskId: result.providerTaskId, renderedPrompt: result.renderedPrompt,
        modelId: channel.model, channelSnapshot: { ...channel.source }, submittedAt: now() };
    } catch (err) {
      await failVersion(v, err);
      return;
    }
    // An accepted render must never become a retryable submission due to a transient DB error.
    for (;;) {
      try {
        await repo.markSubmitted(submitted);
        break;
      } catch (error) {
        if (controller.signal.aborted) throw error;
        await delay(1000, undefined, { ref: false, signal: controller.signal });
      }
    }
    attach(submitted, channel);
  }
  function drain() {
    while (submitting < limit && queue.length && !controller.signal.aborted) {
      submitting++;
      background(queue.shift()!().finally(() => { submitting--; drain(); }));
    }
  }
  function enqueue(batch: ViralBatch, version: ViralVersion, channel: VideoChannel) {
    queue.push(AsyncLocalStorage.bind(() => runAsWorkspaceOwner(() => submit(batch, version, channel))));
    drain();
  }

  async function script(batch: ViralBatch, run: SuitePipelineRun, channel: VideoChannel) {
    try {
      const prompts = deps.promptRepository;
      const vision = (getCurrentActor().kind === "offline_test" ? deps.llmClient : undefined) ?? await s.resolveVision();
      if (!vision || !prompts) throw new BatchError("VIRAL_SCRIPT_UNAVAILABLE", "编剧模型或模板库不可用");
      const input = batch.inputSnapshot as unknown as ViralScriptInput;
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
      const prompt = assembleViralVideoScriptPrompt(template, rules, { ...input,
        productCardSnapshot: batch.productCardSnapshot as unknown as ProductCardSnapshot | null,
        creator: batch.creatorSnapshot && { profileSummary: String(batch.creatorSnapshot.profileSummary) },
        hook: hook && { name: String(hook.name), intro: String(hook.intro), hasVideo: !!(hook.videoObjectKey || hook.externalVideoUrl) } });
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
      const snapshot = ({ code, templateVersionId, versionNo, sourceSha256 }: PromptTemplateRuntime) => ({ code, templateVersionId, versionNo, sourceSha256 });
      const cards = plan.items.map(item => {
        const { slotIndex, videoPrompt, ...content } = item;
        const task = { ...content, id: randomUUID(), suiteId: batch.suiteId, ordinal: slotIndex + 1 };
        const version: ViralVersion = { id: randomUUID(), taskId: task.id, suiteId: batch.suiteId, versionNo: 1, status: "pending", videoPrompt,
          durationSeconds: input.durationSeconds, resolution: input.resolution, aspectRatio: parseViralPlatformRatio(input.platformRatio)!.aspectRatio,
          promptTemplateSnapshot: { ...snapshot(template), rules: rules.map(snapshot) }, inputSnapshot: batch.inputSnapshot };
        return { task, version };
      });
      const proposedTitle = asRecord(decoded).batchTitle;
      const title = initialName !== undefined && typeof proposedTitle === "string" && proposedTitle.trim() ? plan.batchTitle : null;
      if (!await repo.savePlan(batch.suiteId, plan, cards, { run, title, suites: deps.repository, pipelines: runs })) return;
      for (const card of cards) enqueue(batch, card.version, channel);
    } catch (err) {
      await runs.updateRun(run.id, { status: "failed", errorCode: err instanceof BatchError ? err.code : "VIRAL_SCRIPT_FAILED",
        errorMessage: err instanceof BatchError ? err.message :
          err instanceof SyntaxError || (err instanceof Error && err.message === "INVALID_VIRAL_SCRIPT_PLAN")
            ? "编剧返回的分镜格式不正确，请重试" : "编剧服务暂时不可用，请稍后重试", completedAt: now() }, run);
    }
  }

  return { enqueue, sync: (v: ViralVersion, channel: VideoChannel) => runAsWorkspaceOwner(() => attach(v, channel, true)),
    startScript: (batch: ViralBatch, run: SuitePipelineRun, channel: VideoChannel) => background(runAsWorkspaceOwner(() => script(batch, run, channel))),
    async resumeInFlightViralVideoTasks() {
      for (const version of await repo.listInFlightVersions(deps.repository)) {
        if (version.ownerUserId) runWithOwnerUserId(version.ownerUserId, () => attach(version));
        else if (!deps.authService) runWithRequestActor({ kind: "offline_test" }, () => attach(version));
      }
    },
    async dispose() { controller.abort(); queue.length = 0; await Promise.allSettled([...jobs]); },
  };
}
