import { VIRAL_BATCH_BODY_MAX_BYTES } from "../request-body-limit.js";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { randomUUID } from "node:crypto";
import { fail } from "@picagent/core/api-errors";
import { asRecord, now, ok, type AppResponse } from "@picagent/core/api-response";
import type { FastifyInstance } from "fastify";
import { input, respond, type CreationContext } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import { previewStorageObject } from "@picagent/core/http/binary-response";
import { storageRangeResponse } from "../http/storage-range.js";
import { isUuid } from "@picagent/core/http/validators";
import type { ViralVersion } from "@picagent/core/repositories/viral-video-repository";
import type { StudioServices } from "@picagent/core/services/studio-services";
import type { SuitePipelineRun } from "@picagent/core/types";
import { BatchError, prepareBatch, resolveVideoReferences, requiredObject, retryVideoResolution, videoChannel } from "@picagent/core/viral-video/batch-input";
import { zipResponse, type ZipEntryInput } from "@picagent/core/zip";

const base = "/api/viral-video";
const item = base + "/:suiteId";
const card = item + "/tasks/:taskId";

function guarded(handler: (ctx: CreationContext) => Promise<AppResponse>) {
  return async (ctx: CreationContext) => {
    try { return await handler(ctx); }
    catch (err) {
      if (err instanceof BatchError) return fail(err.code, err.status, err.message);
      throw err;
    }
  };
}

function manifestValue(key: string, value: unknown) {
  if (/^(apiKey|authorization|secret|accessToken)$/i.test(key)) return undefined;
  if (typeof value === "string") return value.replace(/https?:\/\/[^\s"<>]+/gi, url => url.split(/[?#]/, 1)[0]);
  return value;
}

export function registerViralVideoRoutes(app: FastifyInstance, s: StudioServices) {
  const { deps, viral: pipeline, viralVideoRepository: repo, pipelineRepository: runs } = s;
  async function load(id: string) {
    const suite = isUuid(id) && await deps.repository.getSuite(id);
    if (!suite || suite.origin !== "viral_video") throw new BatchError("NOT_FOUND", "批次不存在", 404);
    const [batch, run] = await Promise.all([repo.getBatch(id), runs.getLatestRun(id)]);
    if (!batch || !run) throw new BatchError("NOT_FOUND", "批次不存在", 404);
    return { suite, batch, run };
  }
  async function state(id: string) {
    const { suite, batch, run } = await load(id);
    const prefix = base + "/" + id;
    const [images, cards] = await Promise.all([repo.listProductImages(id), repo.listTasks(id)]);
    const tasks = await Promise.all(cards.map(async task => {
      const versions = (await repo.listVersions(task.id)).map(v => ({ ...v, videoUrl: v.status === "completed"
        ? prefix + "/tasks/" + task.id + "/versions/" + v.id + "/video" : null }));
      return { ...task, versions, videoUrl: versions.find(v => v.id === task.currentVersionId)?.videoUrl ?? null };
    }));
    return { ...batch, name: suite.name, suite, run, totalCount: tasks.length, completedCount: tasks.filter(t => t.currentVersionId).length,
      productImages: images.map(img => ({ ...img, originalPreviewUrl: prefix + "/product-images/" + img.id + "/original",
        thumbnailPreviewUrl: prefix + "/product-images/" + img.id + "/thumbnail" })), tasks };
  }

  app.post(base, { bodyLimit: VIRAL_BATCH_BODY_MAX_BYTES, ...input(schemas.videoBatchSchema.partial(), { images: "INVALID_PRODUCT_IMAGES", productImages: "INVALID_PRODUCT_IMAGES", _: "INVALID_VIDEO_FORM" }) }, respond(guarded(async ctx => {
    const key = ctx.idempotencyKey?.trim() || randomUUID();
    const references = await resolveVideoReferences(s, asRecord(ctx.body));
    const existing = await deps.repository.findViralSuiteByIdempotencyKey(key);
    if (existing) return ok(await state(existing.id));
    const discard: string[] = [];
    try {
      const { batch, images, name, channel } = await prepareBatch(s, ctx.body, discard, references);
      const run: SuitePipelineRun = { id: randomUUID(), suiteId: batch.suiteId, idempotencyKey: key, status: "running",
        currentPhase: "viral_scripting", config: { initialName: name, videoModel: channel.model, videoChannel: channel.source }, createdAt: now(), updatedAt: now(), completedAt: null,
        errorCode: null, errorMessage: null };
      const id = await repo.startBatch(batch, images, { key, name, run, suites: deps.repository, pipelines: runs });
      if (id !== batch.suiteId) return ok(await state(id));
      discard.length = 0;
      try {
        return ok(await state(id), 201);
      } finally {
        await pipeline.startScript(run);
      }
    } finally {
      await Promise.allSettled(discard.map(key => deps.storage.delete(key)));
    }
  })));
  app.get(item, respond(guarded(async ({ params }) => ok(await state(params.suiteId)))));
  app.get(item + "/creator-thumbnail", respond(guarded(async ({ params }) => {
    const { batch } = await load(params.suiteId);
    const key = batch.creatorSnapshot?.thumbnailObjectKey ?? batch.creatorSnapshot?.objectKey;
    return typeof key === "string" ? previewStorageObject(deps.storage, key) : fail("NOT_FOUND", 404);
  })));
  app.get(item + "/product-images/:imageId/:kind", respond(guarded(async ({ params: p }) => {
    await load(p.suiteId);
    const img = (await repo.listProductImages(p.suiteId)).find(i => i.id === p.imageId);
    if (!img || !["original", "thumbnail"].includes(p.kind)) return fail("NOT_FOUND", 404);
    return previewStorageObject(deps.storage, p.kind === "original" ? img.objectKey : img.thumbnailObjectKey);
  })));
  async function versions(suiteId: string, taskId: string) {
    if (!(await repo.listTasks(suiteId)).some(t => t.id === taskId)) throw new BatchError("NOT_FOUND", "任务卡不存在", 404);
    return repo.listVersions(taskId);
  }
  app.get(card + "/versions/:versionId/video", respond(guarded(async ({ params: p, headers, query }) => {
    await load(p.suiteId);
    const v = (await versions(p.suiteId, p.taskId)).find(v => v.id === p.versionId);
    if (!v?.videoObjectKey || v.status !== "completed") return fail("NOT_FOUND", 404);
    const res = await storageRangeResponse(deps.storage, v.videoObjectKey, headers.range ?? headers.Range);
    if (query.get("download") === "1" && res.status < 300) {
      res.headers!["content-disposition"] = 'attachment; filename="video-v' + v.versionNo + (v.mimeType === "video/quicktime" ? '.mov"' : '.mp4"');
    }
    return res;
  })));
  app.post(item + "/retry-script", respond(guarded(async ({ params }) => {
    const { batch, run } = await load(params.suiteId);
    if (run.status !== "failed" || run.currentPhase !== "viral_scripting" || (await repo.listTasks(batch.suiteId)).length) return fail("INVALID_SCRIPT_RETRY", 409);
    if (!await deps.modelSettings?.resolve("vision")) return fail("VISION_MODEL_NOT_CONFIGURED", 503);
    const channel = await videoChannel(s, batch, "retry");
    const videoResolution = retryVideoResolution(channel.videoOptions, batch.inputSnapshot.resolution);
    const next = await runs.resumeRun(run, randomUUID(), "viral_scripting", { ...run.config, videoModel: channel.model, videoChannel: channel.source, videoResolution });
    if (!next) return fail("INVALID_SCRIPT_RETRY", 409);
    await pipeline.startScript(next);
    return ok(next, 202);
  })));
  async function requireOriginalChannel(v: ViralVersion) {
    const channel = v.channelSnapshot && v.modelId && await deps.modelSettings?.resolve("video", {
      channelId: String(v.channelSnapshot.channelId), modelId: v.modelId,
    });
    if (!channel || channel.source.baseUrl !== v.channelSnapshot?.baseUrl) {
      throw new BatchError("VIDEO_MODEL_NOT_CONFIGURED", "任务原视频渠道不可用，请前往配置检查默认视频模型和原渠道", 503);
    }
  }
  app.post(item + "/versions/:versionId/sync", respond(guarded(async ({ params: p }) => {
    await load(p.suiteId);
    for (const task of await repo.listTasks(p.suiteId)) {
      const rows = await repo.listVersions(task.id);
      const v = rows.find(row => row.id === p.versionId);
      if (!v) continue;
      if (!v.providerTaskId?.trim() || v !== rows.at(-1)) return fail("INVALID_VIDEO_SYNC", 409);
      if (v.status === "completed") return ok(v);
      if (v.status === "failed") {
        await requireOriginalChannel(v);
        const reopened = { ...v, status: "running" as const, submittedAt: now(), completedAt: null, errorCode: null, errorMessage: null };
        if (!await repo.reopenVersionForSync(reopened, runs)) return fail("INVALID_VIDEO_SYNC", 409);
        return ok(await pipeline.refresh(reopened));
      }
      if (v.status !== "running") return fail("INVALID_VIDEO_SYNC", 409);
      return ok(await pipeline.refresh(v));
    }
    return fail("NOT_FOUND", 404);
  })));
  app.post(card + "/sync", respond(guarded(async ({ params: p }) => {
    await load(p.suiteId);
    const rows = await versions(p.suiteId, p.taskId);
    const prev = rows.at(-1);
    if (prev?.status !== "failed" || rows.some(v => v.status === "pending" || v.status === "running") ||
        !prev.providerTaskId?.trim() || !prev.channelSnapshot || !prev.modelId) {
      return fail("INVALID_VIDEO_SYNC", 409, "当前版本没有可同步的上游任务");
    }
    await requireOriginalChannel(prev);
    const reopened: ViralVersion = { ...prev, status: "running", submittedAt: now(), completedAt: null, errorCode: null, errorMessage: null };
    if (!await repo.reopenVersionForSync(reopened, runs)) return fail("INVALID_VIDEO_SYNC", 409, "请检查最新版本状态后再试");
    await pipeline.sync(reopened);
    return ok(reopened, 202);
  })));
  function prepareNextVersion(prev: ViralVersion, channel: Awaited<ReturnType<typeof videoChannel>>, videoPrompt: string): ViralVersion {
    const resolution = retryVideoResolution(channel.videoOptions, prev.resolution ?? prev.inputSnapshot.resolution);
    return {
      id: randomUUID(), suiteId: prev.suiteId, taskId: prev.taskId, versionNo: prev.versionNo + 1, status: "pending",
      modelId: channel.model, channelSnapshot: { ...channel.source },
      videoPrompt, inputSnapshot: { ...prev.inputSnapshot, resolution }, promptTemplateSnapshot: prev.promptTemplateSnapshot,
      durationSeconds: prev.durationSeconds, aspectRatio: prev.aspectRatio, resolution,
    };
  }
  async function startNextVersion(next: ViralVersion) {
    if (!await repo.beginNextVersion(next, runs)) return null;
    await pipeline.enqueue(next);
    return next;
  }

  app.post(item + "/retry-failed", respond(guarded(async ({ params: p }) => {
    const { batch, run } = await load(p.suiteId);
    if (run.currentPhase === "viral_scripting") return fail("INVALID_VIDEO_RETRY", 409, "请先完成编剧规划");
    const channel = await videoChannel(s, batch, "retry");
    const candidates: ViralVersion[] = [];
    let skippedUnknownCount = 0;
    for (const task of await repo.listTasks(p.suiteId)) {
      const rows = await repo.listVersions(task.id);
      const prev = rows.at(-1);
      if (prev?.status !== "failed" || rows.some(v => v.status === "pending" || v.status === "running")) continue;
      if (prev.errorCode === "VIDEO_SUBMISSION_UNKNOWN") {
        skippedUnknownCount++;
        continue;
      }
      candidates.push(prepareNextVersion(prev, channel, prev.videoPrompt));
    }
    const retried: ViralVersion[] = [];
    for (const candidate of candidates) {
      const next = await startNextVersion(candidate);
      if (next) retried.push(next);
    }
    if (!retried.length) {
      return skippedUnknownCount
        ? fail("VIDEO_SUBMISSION_UNKNOWN", 409, "存在提交结果未知的任务，请先核对上游后再单条处理")
        : fail("INVALID_VIDEO_RETRY", 409, "当前批次没有可重试的失败视频");
    }
    return ok({ retriedCount: retried.length, skippedUnknownCount, versions: retried }, 202);
  })));

  for (const action of ["retry", "regenerate"]) {
    app.post(card + "/" + action, action === "retry" ? {} : input(schemas.videoRegenerateSchema, "INVALID_VIDEO_PROMPT"), respond(guarded(async ({ params: p, body }) => {
      const { batch } = await load(p.suiteId);
      const rows = await versions(p.suiteId, p.taskId);
      const prev = rows.at(-1);
      if (!prev || rows.some(v => ["running","pending"].includes(v.status)) || (action === "retry" && prev.status !== "failed")) {
        return fail("INVALID_VIDEO_RETRY", 409, "请检查最新版本状态后再试");
      }
      const text = action === "retry" ? prev.videoPrompt : asRecord(body).videoPrompt;
      if (typeof text !== "string" || !text.trim() || [...text].length > 4000) return fail("INVALID_VIDEO_PROMPT", 400);
      const channel = await videoChannel(s, batch, "retry");
      const next = await startNextVersion(prepareNextVersion(prev, channel, text.trim()));
      if (!next) return fail("INVALID_VIDEO_RETRY", 409);
      return ok(next, 202);
    })));
  }
  app.patch(card + "/current-version", input(schemas.videoVersionSchema, "INVALID_CURRENT_VERSION"), respond(guarded(async ({ params: p, body }) => {
    await load(p.suiteId);
    const id = asRecord(body).versionId;
    const version = (await versions(p.suiteId, p.taskId)).find(v => v.id === id);
    if (!version && typeof id === "string" && workspaceOwnerId()) return fail("INVALID_CURRENT_VERSION", 404);
    if (version?.status !== "completed" ||
        typeof id !== "string" || !await repo.setCurrentVersion(p.taskId, id)) return fail("INVALID_CURRENT_VERSION", 400);
    return ok({ currentVersionId: id });
  })));
  app.get(item + "/export.zip", respond(guarded(async ({ params }) => {
    const view = await state(params.suiteId);
    if (!view.completedCount) return fail("NO_COMPLETED_VIDEOS", 400, "批次中还没有可导出的视频");
    const entries: ZipEntryInput[] = [];
    const copy: string[] = [];
    const tasks = [];
    for (const task of view.tasks) {
      const current = task.versions.find(v => v.id === task.currentVersionId);
      if (current?.videoObjectKey) {
        const title = [...task.title.normalize("NFKC").replace(/[^\p{L}\p{N} _-]/gu, "_")].slice(0,64).join("");
        const name = String(task.ordinal).padStart(2,"0") + "-" + task.scriptType + "-" + title + ".mp4";
        entries.push({ name, data: (await requiredObject(deps.storage, current.videoObjectKey)).bytes });
        const post = task.postCopy;
        if (post) copy.push([task.title, post.title, post.description, Array.isArray(post.hashtags) ? post.hashtags.join(" ") : ""].join("\n"));
      }
      tasks.push({ ...task, versionNo: current?.versionNo, videoPrompt: current?.videoPrompt, modelId: current?.modelId, channelName: current?.channelSnapshot?.channelName });
    }
    if (copy.length) entries.push({ name: "post-copy.txt", data: Buffer.from(copy.join("\n\n")) });
    const { run: _run, ...manifest } = view;
    entries.push({ name: "manifest.json", data: Buffer.from(JSON.stringify({ ...manifest, tasks }, manifestValue, 2)) });
    return zipResponse(entries, { "content-disposition": 'attachment; filename="viral-videos.zip"' });
  })));
}
