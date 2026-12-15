import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { getCurrentActor, runWithOwnerUserId } from "@picagent/core/auth/request-actor";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { imageHash, type LayeredDesign } from "@picagent/core/services/suite-layered-compositor";
import { generateSuiteLayoutGuide } from "@picagent/core/services/suite-layout-guide";
import type { ImageEditRequest } from "@picagent/core/types";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { waitUntil } from "./wait-until.js";

const palette = { primary: "#293341", secondary: "#2686A2", background: "#FDFDFD" };
const layered = { layoutId: "scene_circle_zoom", renderMode: "layered_composite" };

async function setup(t: TestContext, inspectGeneratedImage?: () => Promise<unknown>) {
  const { service, reader, admin } = await createRoleSessions();
  const actor = await service.authenticateHeaders(reader);
  assert.ok(actor.authenticated);
  const repository = new MemorySuiteRepository(), storage = new MemoryStorage(), taskRepository = new MemoryTaskRepository();
  const suite = await runWithOwnerUserId(actor.user.id, () => repository.createSuite("台灯"));
  const imageId = randomUUID();
  const key = `suites/${suite.id}/inputs/${imageId}/original`;
  const original = await sharp({ create: { width: 800, height: 800, channels: 3, background: "orange" } }).png().toBuffer();
  const base = await sharp({ create: { width: 768, height: 1024, channels: 3, background: "#f0ece0" } }).png().toBuffer();
  await storage.put({ key, contentType: "image/png", bytes: original });
  await repository.createInputImage({
    id: imageId, suiteId: suite.id, ordinal: 1, originalObjectKey: key, thumbnailObjectKey: key, sha256: imageHash(original),
    width: 800, height: 800, mimeType: "image/png", originalFilename: "lamp.png", currentBaseVersionId: null, createdAt: new Date().toISOString(),
  });
  const { task } = await taskRepository.createCustomTask({
    suiteId: suite.id, planSnapshotId: null, imageType: "detail", title: "台灯", purpose: "卖点",
    promptDraft: "当前类别提示词：旧版式左胶囊卖点", sourceInputImageId: imageId, generationParams: {
      ratio: "3:4", stylePalette: palette, sellingPointLayoutId: "left_pills_right_hero", sellingPointLayoutVersion: 1,
      textContent: [{ text: "护眼柔光", source: "human_supplement" }, { text: "轻巧随行", source: "human_supplement" }],
    },
  });
  const calls: ImageEditRequest[] = [];
  const provider = {
    supportsMultipleImages: true, maxReferenceImages: 10,
    async edit(request: ImageEditRequest) {
      const owner = getCurrentActor();
      assert.equal(owner.kind === "user" && owner.userId, actor.user.id);
      calls.push(request);
      return { bytes: base, mimeType: "image/png" };
    },
  };
  const app = createSuiteStudioApp({
    authService: service, repository, taskRepository, storage, provider,
    ...(inspectGeneratedImage && { llmClient: {
      provider: "test", model: "offline", isFake: true,
      async generatePlan() { throw Error("unexpected planning"); },
      inspectGeneratedImage,
    } }),
  });
  t.after(() => app.dispose());
  const post = (action: string, payload: object, headers: Record<string, string> = reader) =>
    app.fastify.inject({ method: "POST", url: `/api/tasks/${task.id}/${action}`, payload, headers });
  const relayout = async (payload: object, key: string) => {
    const res = await post("relayout", payload, { ...reader, "idempotency-key": key });
    assert.equal(res.statusCode, 202, res.body);
    const { batchId, taskId } = res.json().data;
    assert.equal(taskId, task.id);
    const batch = await waitUntil(() => taskRepository.getBatch(batchId), batch => batch?.status !== "running", 10000);
    assert.equal(batch?.status, "completed");
    return (await taskRepository.listTaskVersions(task.id)).versions[0];
  };
  return { app, post, reader, admin, relayout, calls, original, base, storage, taskRepository, task, provider };
}

test("OpenAPI 3.1 公开合法版式、幂等头、文案限制与三个响应结构", async t => {
  const { app, admin } = await setup(t);
  const spec = (await app.fastify.inject({ url: "/api/openapi.json", headers: admin })).json();
  assert.match(spec.openapi, /^3\.1\./);
  const audit = spec.paths["/api/tasks/{taskId}/visual-audit"].post;
  assert.ok(audit.requestBody.content["application/json"].schema.properties.versionId);
  assert.ok(audit.responses["202"].content["application/json"].schema.properties.data.properties.versionId);
  const swap = spec.paths["/api/tasks/{taskId}/relayout"].post;
  assert.ok(swap.parameters.some((p: { name: string; required: boolean }) => p.name === "idempotency-key" && p.required));
  assert.equal(swap.requestBody.content["application/json"].schema.properties.layoutId.enum.length, 15);
  assert.ok(swap.responses["202"].content["application/json"].schema.properties.data.properties.batchId);
  const edit = spec.paths["/api/tasks/{taskId}/recomposite-text"].post;
  assert.equal(edit.requestBody.content["application/json"].schema.properties.items.maxItems, 3);
  assert.ok(edit.responses["200"].content["application/json"].schema.properties.data.properties.version);
});

test("三个入口先校验工作区，再校验请求体，访客 401，其他账号含管理员 404", async t => {
  const { post, admin, reader, calls } = await setup(t);
  for (const [action, body] of [["visual-audit", {}], ["relayout", layered], ["recomposite-text", { headline: "标题" }]] as const) {
    assert.equal((await post(action, body, {})).statusCode, 401);
    assert.equal((await post(action, body, { ...admin, "idempotency-key": "other" })).statusCode, 404);
    assert.equal((await post(action, {}, admin)).statusCode, 404);
  }
  assert.equal((await post("visual-audit", { versionId: "bad" })).statusCode, 400);
  assert.equal((await post("visual-audit", {})).statusCode, 409);
  assert.equal((await post("visual-audit", { versionId: randomUUID() })).statusCode, 404);
  assert.equal((await post("relayout", layered)).json().error.code, "MISSING_IDEMPOTENCY_KEY");
  assert.equal((await post("relayout", { layoutId: "illegal" }, { ...reader, "idempotency-key": "invalid" })).statusCode, 400);
  assert.equal((await post("recomposite-text", { headline: " " })).statusCode, 400);
  assert.equal((await post("recomposite-text", { headline: "标题", items: Array(4).fill({ title: "x" }) })).statusCode, 400);
  assert.equal((await post("recomposite-text", { headline: "标题", versionId: randomUUID() })).statusCode, 404);
  assert.equal(calls.length, 0);
});

test("换版从原图生成并冻结引导，重复提交幂等，按指定历史版本改字且保留终版", async t => {
  const { task, reader, relayout, post, calls, storage, base, original, taskRepository } = await setup(t);
  const first = await relayout({ layoutId: "hero_color_block", renderMode: "text_only" }, "first");
  const conflict = await post("recomposite-text", { headline: "新文案" });
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json().error.code, "TASK_VERSION_NOT_LAYERED");
  const second = await relayout(layered, "second");
  assert.equal(second.contextSnapshot.parentVersionId, first.id);
  const duplicate = await post("relayout", { layoutId: "floating_data_cards" }, { ...reader, "idempotency-key": "second" });
  assert.equal(duplicate.json().data.batchId, (await taskRepository.getSlot(second.slotId))?.batchId);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].images?.map(i => i.role), ["product", "layout_reference"]);
  assert.deepEqual(calls[1].image, original);
  assert.equal(calls[1].images?.at(-1)?.filename, "layout-guide.png");
  assert.equal(imageHash(calls[1].images!.at(-1)!.bytes), (await generateSuiteLayoutGuide(layered.layoutId, "3:4")).sha256);
  assert.match(calls[1].prompt, /第2张图.*严禁照抄线框/);
  assert.match(calls[1].prompt, /严禁绘制任何营销文字/);
  assert.doesNotMatch(calls[1].prompt, /旧版式|撞色|\.webp/);
  const updated = (await taskRepository.getTask(task.id))!;
  assert.equal(updated.generationParams.sellingPointLayoutId, layered.layoutId);
  assert.match(updated.promptDraft, /护眼柔光/);
  const design = second.contextSnapshot.layeredDesign as LayeredDesign;
  assert.deepEqual(design.palette, palette);
  assert.equal(design.baseBackgroundSha256, imageHash(base));
  assert.deepEqual((await storage.get(design.baseBackgroundObjectKey))?.bytes, base);
  assert.equal(design.zoomCrop?.sha256, imageHash(original));
  await taskRepository.selectVersion(task.id, first.id, "final");
  await taskRepository.selectVersion(task.id, first.id, "current");
  const edited = await post("recomposite-text", { versionId: second.id, headline: "阅读时光" });
  assert.equal(edited.statusCode, 200, edited.body);
  const third = edited.json().data.version;
  assert.equal(third.contextSnapshot.parentVersionId, second.id);
  assert.equal(third.contextSnapshot.layeredDesign.baseBackgroundSha256, design.baseBackgroundSha256);
  assert.equal(third.contextSnapshot.layeredDesign.headline, "阅读时光");
  assert.notEqual(third.sha256, second.sha256);
  assert.equal(third.versionNumber, 3);
  const fourth = (await post("recomposite-text", { headline: "阅读时光 Pro" })).json().data.version;
  assert.equal(fourth.contextSnapshot.parentVersionId, third.id);
  const { versions } = await taskRepository.listTaskVersions(task.id);
  assert.deepEqual(versions.filter(v => v.isCurrent).map(v => v.id), [fourth.id]);
  assert.deepEqual(versions.filter(v => v.isFinal).map(v => v.id), [first.id]);
  await storage.put({ key: design.baseBackgroundObjectKey, contentType: "image/png", bytes: original });
  assert.equal((await post("recomposite-text", { headline: "拒绝替换" })).statusCode, 409);
  assert.equal((await taskRepository.listTaskVersions(task.id)).versions.length, 4);
  assert.equal(calls.length, 2);
});

test("单图渠道和超限渠道只送商品图并记录降级", async t => {
  const { relayout, calls, provider } = await setup(t);
  provider.supportsMultipleImages = false;
  const single = await relayout(layered, "single");
  assert.equal(single.contextSnapshot.layoutGuideDegradedReason, "multi_image_unsupported");
  provider.supportsMultipleImages = true;
  provider.maxReferenceImages = 1;
  const limited = await relayout(layered, "limited");
  assert.equal(limited.promptSnapshot.layoutGuideDegradedReason, "image_limit");
  assert.equal(limited.contextSnapshot.layoutRenderMode, "text_only");
  for (const request of calls) {
    assert.deepEqual(request.images?.map(i => i.role), ["product"]);
    assert.doesNotMatch(request.prompt, /参考图角色说明|heroBox/);
  }
});

test("文案无法排入时保留底图并记录原因，不重试付费生图，也不创建可改字的伪图层", async t => {
  const { task, relayout, calls, base, post, taskRepository } = await setup(t);
  await taskRepository.updateTask(task.id, {
    generationParams: { ...task.generationParams, textContent: ["轻便", "防".repeat(160)] },
  });
  const result = await relayout({ ...layered, layoutId: "ambient_three_icons" }, "overflow");
  assert.equal(result.contextSnapshot.layeredFallbackReason, "text_overflow");
  assert.equal(result.contextSnapshot.baseBackgroundSha256, imageHash(base));
  assert.equal(result.contextSnapshot.layeredDesign, undefined);
  assert.equal((await post("recomposite-text", { headline: "新文案" })).statusCode, 409);
  assert.equal(calls.length, 1);
});

test("初次出图读取任务级渲染模式，沿图编辑不继承分层快照或引导图", async t => {
  const { task, post, reader, calls, taskRepository } = await setup(t);
  await taskRepository.updateTask(task.id, {
    generationParams: { ...task.generationParams, layoutRenderMode: "layered_composite" },
  });
  const generate = async (body: object) => {
    const response = await post("generate", body, { ...reader, "idempotency-key": randomUUID() });
    assert.equal(response.statusCode, 202, response.body);
    const { batchId } = response.json().data;
    await waitUntil(() => taskRepository.getBatch(batchId), batch => batch?.status === "completed", 10000);
    return (await taskRepository.listTaskVersions(task.id)).versions[0];
  };
  const first = await generate({});
  assert.ok(first.contextSnapshot.layeredDesign);
  assert.deepEqual(calls[0].images?.map(i => i.role), ["product", "layout_reference"]);
  const edit = await generate({ editSourceVersionId: first.id, additionalPrompt: "调整光照" });
  assert.equal(edit.contextSnapshot.layeredDesign, undefined);
  assert.equal(edit.contextSnapshot.layeredPlan, undefined);
  assert.deepEqual(calls[1].images?.map(i => i.role), ["source", "product"]);
  assert.doesNotMatch(calls[1].prompt, /heroBox|仅生成无营销字|参考图角色说明/);
  assert.equal((await post("recomposite-text", { headline: "不可改" })).statusCode, 409);
});

test("当前版本核对接受空请求，重复点击复用同一次核对，人工确认终版后丢弃迟到结果", async t => {
  let checks = 0;
  const finish = Promise.withResolvers<void>();
  const { app, reader, post, relayout, taskRepository, task, calls } = await setup(t, async () => {
    checks++;
    await finish.promise;
    return { issues: [] };
  });
  try {
    const version = await relayout(layered, "before-audit");
    const response = await app.fastify.inject({ method: "POST", url: `/api/tasks/${task.id}/visual-audit`, headers: reader });
    assert.equal(response.statusCode, 202, response.body);
    assert.deepEqual(response.json().data, { taskId: task.id, versionId: version.id, status: "pending" });
    await waitUntil(async () => checks, count => count > 0, 3000);
    const repeated = await post("visual-audit", { versionId: version.id });
    assert.equal(repeated.statusCode, 202);
    assert.deepEqual(repeated.json().data, response.json().data);
    await taskRepository.selectVersion(task.id, version.id, "final");
    assert.equal((await post("visual-audit", {})).statusCode, 409);
    await taskRepository.clearFinalVersion(task.id);
  } finally { finish.resolve(); }
  await app.dispose();
  const [current] = (await taskRepository.listTaskVersions(task.id)).versions;
  assert.equal(current.contextSnapshot.visualAuditPending, undefined);
  assert.equal(current.contextSnapshot.visualQc, undefined);
  assert.equal(calls.length, 1);
  assert.equal(checks, 1);
});

test("内存核对快照忽略键顺序，仍拒绝旧快照覆盖较新的核对", async t => {
  const { taskRepository, relayout } = await setup(t);
  const version = await relayout(layered, "audit-order");
  const contextSnapshot = Object.fromEntries(Object.entries(version.contextSnapshot).reverse());
  const pending = { id: randomUUID(), expiresAt: Date.now() + 60_000 };
  assert.ok(await taskRepository.updateVisualAudit({ ...version, contextSnapshot }, pending));
  assert.equal(await taskRepository.updateVisualAudit(version, null), false);
  const [current] = (await taskRepository.listTaskVersions(version.taskId)).versions;
  assert.deepEqual(current.contextSnapshot.visualAuditPending, pending);
});

test("本地秒改文案写入失败时保留预览，不向结果卡提供付费重试记录", async t => {
  const { reader, post, app, task, taskRepository, relayout, storage, calls } = await setup(t);
  const version = await relayout(layered, "before-local-error");
  storage.put = async () => { throw Error("STORAGE_UNAVAILABLE"); };
  const result = await post("recomposite-text", { headline: "阅读时光" });
  assert.equal(result.json().error.code, "GENERATION_PERSIST_FAILED");
  const failed = (await taskRepository.listTaskVersions(task.id)).attempts.at(-1);
  assert.equal(failed?.provider, "local");
  assert.equal(failed?.status, "failed");
  const state = await app.fastify.inject({ method: "GET", url: `/api/suites/${task.suiteId}/studio-state`, headers: reader });
  assert.equal(state.statusCode, 200);
  const [card] = state.json().data.cards;
  assert.equal(card.versionId, version.id);
  assert.equal(card.taskStatus, "failed");
  assert.equal(card.failedAttemptId, null);
  assert.equal(calls.length, 1);
});
