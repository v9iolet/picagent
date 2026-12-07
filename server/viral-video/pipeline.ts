import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ProductCardSnapshot } from "../../shared/product-card.js";
import { parseViralPlatformRatio } from "../../shared/viral-video.js";
import { asRecord, now } from "../api-response.js";
import type { PromptTemplateRuntime } from "../prompt-library.js";
import type { ViralBatch, ViralVersion } from "../repositories/viral-video-repository.js";
import type { StudioServices } from "../services/studio-services.js";
import type { SuitePipelineRun, VideoChannel } from "../types.js";
import { BatchError, requiredObject } from "./batch-input.js";
import { assembleViralVideoScriptPrompt, parseViralVideoScriptPlan, type ViralScriptInput } from "./scripting.js";

export function createViralPipeline(s: StudioServices) {
  const { deps, viralVideoRepository: repo, pipelineRepository: runs } = s;
  const { storage } = deps;
  const controller = new AbortController();
  const active = new Set<string>();
  const jobs = new Set<Promise<void>>();
  const queue: Array<() => Promise<void>> = [];
  let submitting = 0;
  const limit = Math.max(1, Math.floor(deps.videoGenerationConcurrency ?? 2));
  const timeout = deps.videoTaskTimeoutMs ?? 20 * 60_000;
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

  async function poll(v: ViralVersion, channel?: VideoChannel) {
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
      while (!signal.aborted && Date.now() < deadline) {
        await delay(Math.min(interval, deadline - Date.now()), undefined, { ref: false, signal });
        if (Date.now() >= deadline) break;
        const result = await deps.videoProvider.queryTask(request);
        signal.throwIfAborted();
        if (result.status === "pending") continue;
        if (result.status === "failed") throw new BatchError(result.errorCode ?? "VIDEO_GENERATION_FAILED", result.errorMessage ?? "上游视频生成失败");
        const { bytes, mimeType } = await deps.videoProvider.downloadVideo({ ...request, downloadUrl: result.downloadUrl });
        signal.throwIfAborted();
        if (Date.now() >= deadline) break;
        const key = `viral-videos/${v.suiteId}/${v.taskId}/v${v.versionNo}.mp4`;
        await storage.put({ key, bytes, contentType: mimeType });
        await repo.finishVersion({ ...v, status: "completed", videoObjectKey: key, mimeType, byteSize: bytes.length, completedAt: now() });
        await summarize(v.suiteId);
        return;
      }
      throw expired();
    } catch (err) {
      if (!controller.signal.aborted) await failVersion(v, Date.now() >= deadline || signal.aborted ? expired() : err);
    } finally { active.delete(v.id); }
  }

  function attach(v: ViralVersion, channel?: VideoChannel) {
    if (controller.signal.aborted || active.has(v.id)) return;
    active.add(v.id);
    background(poll(v, channel));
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
        return `data:${contentType};base64,${bytes.toString("base64")}`;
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
    queue.push(() => submit(batch, version, channel));
    drain();
  }

  async function script(batch: ViralBatch, run: SuitePipelineRun, channel: VideoChannel) {
    try {
      const prompts = deps.promptRepository;
      const vision = deps.llmClient ?? await s.resolveVision();
      if (!vision || !prompts) throw new Error("编剧模型或模板库不可用");
      const input = batch.inputSnapshot as unknown as ViralScriptInput;
      const ruleCodes = Object.entries(input.viralTypes ?? {}).filter(([, count]) => count > 0).map(([code]) => "viral-video.rule." + code);
      async function templates(stage: "viral_video_script" | "viral_video_type_rule", codes: string[]) {
        const published = await prompts!.listPublished(stage);
        return Promise.all(codes.map(async code => {
          const ref = published.find(row => row.code === code);
          const template = ref && await prompts!.getPublishedVersion(ref.templateVersionId, stage);
          if (!template) throw new Error("缺少已发布模板 " + code);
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
      const plan = parseViralVideoScriptPlan(decoded, { ...prompt, needPostCopy: input.needPostCopy, productCardName: String(run.config.initialName) });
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
      const title = typeof proposedTitle === "string" && proposedTitle.trim() ? plan.batchTitle : null;
      if (!await repo.savePlan(batch.suiteId, plan, cards, { run, title, suites: deps.repository, pipelines: runs })) return;
      for (const card of cards) enqueue(batch, card.version, channel);
    } catch (err) {
      await runs.updateRun(run.id, { status: "failed", errorCode: "VIRAL_SCRIPT_FAILED",
        errorMessage: err instanceof Error && !(err instanceof SyntaxError) && err.message !== "INVALID_VIRAL_SCRIPT_PLAN" ? err.message : "编剧返回的分镜格式不正确，请重试", completedAt: now() }, run);
    }
  }

  return { enqueue, startScript: (batch: ViralBatch, run: SuitePipelineRun, channel: VideoChannel) => background(script(batch, run, channel)),
    async resumeInFlightViralVideoTasks() {
      for (const version of await repo.listInFlightVersions(deps.repository)) attach(version);
    },
    async dispose() { controller.abort(); queue.length = 0; await Promise.allSettled([...jobs]); },
  };
}
