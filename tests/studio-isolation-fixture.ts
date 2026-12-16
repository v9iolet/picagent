import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { waitUntil } from "./wait-until.js";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { PostgresPlanRepository } from "@picagent/core/repositories/postgres-plan-repository";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { ModelSettings, type ModelSettingsState } from "@picagent/core/model-settings";
import { PostgresPipelineRepository } from "@picagent/core/repositories/postgres-pipeline-repository";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import type { Pool } from "pg";
import sharp from "sharp";
import { createSuiteStudioApp, type AppResponse } from "@picagent/api/app";
import { resolveRequestActor, runWithRequestActor, workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { createImageEditorApi } from "@picagent/api/image-editor-api";
import { ImageEditorService, MemoryImageEditorRepository } from "@picagent/core/image-editor";
import { PostgresAuthRepository } from "@picagent/core/repositories/postgres-auth-repository";
import { PostgresImageEditorRepository } from "@picagent/core/repositories/postgres-image-editor-repository";
import { PostgresListingRepository } from "@picagent/core/repositories/postgres-listing-copy-repository";
import { PostgresReverseRepository } from "@picagent/core/repositories/postgres-reverse-repository";
import { MemoryReverseRepository } from "@picagent/core/repositories/memory-reverse-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { PostgresSuiteRepository } from "@picagent/core/repositories/postgres-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { PostgresTaskRepository } from "@picagent/core/repositories/postgres-task-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { PostgresViralVideoRepository } from "@picagent/core/repositories/postgres-viral-video-repository";
import { PostgresProductCardRepository } from "@picagent/core/repositories/postgres-product-card-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { seedVersions } from "./workspace-isolation-fixture.js";

function data<T>(response: AppResponse, status = 200): T {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.ok("data" in response.body);
  return response.body.data as T;
}

export async function exerciseStudioIsolation(pool?: Pool) {
  const sessions = await createRoleSessions(pool && new PostgresAuthRepository(pool));
  const cookies = [sessions.reader, await sessions.addReader("second"), sessions.admin];
  const suites = pool ? new PostgresSuiteRepository(pool) : new MemorySuiteRepository();
  const tasks = pool ? new PostgresTaskRepository(pool) : new MemoryTaskRepository();
  const reverse = pool ? new PostgresReverseRepository(pool) : new MemoryReverseRepository();
  const videos = pool ? new PostgresViralVideoRepository(pool) : new MemoryViralVideoRepository();
  const editor = pool ? new PostgresImageEditorRepository(pool) : new MemoryImageEditorRepository();
  const pipelines = pool ? new PostgresPipelineRepository(pool) : new MemoryPipelineRepository();
  const settings: ModelSettingsState = {
    channels: [{ id: "fixture", name: "离线渠道", apiKey: "fixture", baseUrl: "https://offline.invalid/v1",
      models: [{ id: "vision", capability: "vision", protocol: "openai-chat" }, { id: "image", capability: "image", protocol: "openai-images" }, { id: "minimax-h3", capability: "video", protocol: "openai-videos" }] }],
    preferences: { image: { channelId: "fixture", modelId: "image" }, vision: { channelId: "fixture", modelId: "vision" }, video: { channelId: "fixture", modelId: "minimax-h3" } },
  };
  const plans = pool ? new PostgresPlanRepository(pool) : new MemoryPlanRepository();
  let emptyChannels = false;
  let channelReads = 0;
  const modelSettings = new ModelSettings({
    async read() {
      channelReads++;
      return emptyChannels ? { channels: [], preferences: { image: null, vision: null, video: null } } : settings;
    },
    async update() { throw new Error("测试不应修改渠道"); },
  });
  // Built-in hooks now require signed media URLs, even on the offline video provider.
  const storage = new MemoryStorage(true);
  const png = await sharp({ create: { width: 256, height: 256, channels: 3, background: "blue" } }).png().toBuffer();
  const image = { bytes: png, width: 256, height: 256, mimeType: "image/png" };
  const calls: Array<string | null> = [];
  const app = createSuiteStudioApp({ authService: sessions.service, repository: suites, taskRepository: tasks,
    promptRepository: new MemoryPromptRepository(), planRepository: plans, reverseRepository: reverse, viralVideoRepository: videos, pipelineRepository: pipelines, storage, modelSettings,
    videoProvider: {
      async submitTask() { throw new Error("测试不应出片"); },
      async queryTask() { throw new Error("测试不应轮询"); },
      async downloadVideo() { throw new Error("测试不应下载"); },
    },
    productCardRepository: pool && new PostgresProductCardRepository(pool),
    listingRepository: pool && new PostgresListingRepository(pool),
    imageEditorApi: createImageEditorApi(new ImageEditorService(editor, {
      name: "fixture", version: "1", capabilitiesVersion: "1",
      capabilities: () => ({ imageToImage: true, addText: true, changeText: true, redraw: true, erase: true, outpaint: true, currentVersionInput: true }),
      edit: async () => { calls.push(workspaceOwnerId()); return image; },
    }, storage, async () => image)),
  });
  const templateId = pool ? (await pool.query("SELECT id FROM prompt_library.prompt_template_versions LIMIT 1")).rows[0].id : randomUUID();
  const spaces = await Promise.all(cookies.map(async cookie => {
    const request = (method: string, path: string, body?: unknown) =>
      app.request(method, path, { headers: { ...cookie, "idempotency-key": "shared-key" }, body });
    const actor = await resolveRequestActor(sessions.service, cookie);
    assert.ok(actor.kind === "user");
    const { id } = data<{ id: string }>(await request("POST", "/api/suites", { name: actor.username, origin: "canvas" }), 201);
    const seeded = await runWithRequestActor(actor, () => seedVersions(id, suites, tasks, editor, storage, templateId));
    const snapshot = await plans.appendRevision({
      id: randomUUID(), suiteId: id, revisionNumber: 1, revisionKind: "human", parentSnapshotId: null,
      templateVersionId: templateId, dynamicInput: {}, humanInput: {}, chunks: [], inputImageIds: [seeded.inputId],
      baseVersionIds: [], provider: { name: "fixture", model: "fixture", isFake: true }, requestSummary: {},
      rawOutputSummary: {}, schemaVersion: "suite-plan-v1", items: [], createdAt: new Date().toISOString(),
    });
    const { plan } = await runWithRequestActor(actor, () => reverse.createPlan("shared-key"));
    const listing = data<{ id: string }>(await request("POST", "/api/listing-copies", { sourceSuiteId: id }), 201);
    const card = data<{ id: string }>(await request("POST", "/api/product-cards", { name: "商品", sellingPoints: ["防滑"], specifications: "500ml", materialsCraft: "不锈钢", audienceScenarios: "户外", packageContents: "杯子" }), 201);
    const creator = data<{ id: string }>(await request("POST", "/api/viral-video/creators/upload", { bytesBase64: png.toString("base64") }), 201);
    const generatedId = randomUUID();
    await runWithRequestActor(actor, async () => {
      const portrait = await videos.getCreator(creator.id);
      assert.ok(portrait);
      await videos.addCreator({ ...portrait, id: generatedId, sourceKind: "ai_generated", formSnapshot: {} });
    });
    const hook = data<{ id: string }>(await request("POST", "/api/viral-video/hooks", { name: "钩子", intro: "手法",
      categoryCode: "sensory_impact", videoSourceKind: "external_url", externalVideoUrl: "https://example.com/video.mp4", durationSeconds: 3 }), 201);
    const mediaPrefix = `viral-hooks/${actor.userId}/${hook.id}/`;
    await runWithRequestActor(actor, async () => {
      const videoObjectKey = mediaPrefix + "video.mp4", coverObjectKey = mediaPrefix + "cover.webp";
      await storage.put({ key: videoObjectKey, bytes: Buffer.from(actor.userId), contentType: "video/mp4" });
      await storage.put({ key: coverObjectKey, bytes: png, contentType: "image/webp" });
      await videos.updateHook(hook.id, { videoSourceKind: "upload", videoObjectKey, coverObjectKey,
        width: 256, height: 256, externalVideoUrl: null });
    });
    const origins = await runWithRequestActor(actor, () => Promise.all((["suite_studio", "replica", "aplus", "viral_video"] as const)
      .map(origin => suites.createSuite(origin, undefined, origin))));
    const videoSuite = origins[3].id;
    const videoTask = randomUUID(), videoVersion = randomUUID();
    await runWithRequestActor(actor, async () => {
      const now = new Date().toISOString();
      await pipelines.createRun({ id: randomUUID(), suiteId: origins[2].id, idempotencyKey: "previous-plan",
        status: "failed", currentPhase: "aplus_planning", config: { inputSnapshot: { visualStyle: "auto" } },
        errorCode: "APLUS_PLAN_FAILED", errorMessage: null, createdAt: now, updatedAt: now, completedAt: now });
      await pipelines.createRun({ id: randomUUID(), suiteId: videoSuite, idempotencyKey: "fixture", status: "running",
        currentPhase: "viral_scripting", config: {}, errorCode: null, errorMessage: null, createdAt: now, updatedAt: now, completedAt: null });
      await videos.createBatch({ suiteId: videoSuite, inputSnapshot: {}, productCardSnapshot: null, creatorSnapshot: null, hookSnapshot: null, planSnapshot: null }, []);
      await videos.addTask({ id: videoTask, suiteId: videoSuite, ordinal: 1, title: "视频", scriptType: "custom", storyboardSummary: "", postCopy: null });
      await videos.addVersion({ id: videoVersion, suiteId: videoSuite, taskId: videoTask, versionNo: 1, status: "completed", videoPrompt: "视频",
        videoObjectKey: videoSuite + "/final.mp4", mimeType: "video/mp4", promptTemplateSnapshot: {}, inputSnapshot: {} });
      await storage.put({ key: videoSuite + "/final.mp4", contentType: "video/mp4", bytes: Buffer.from(videoSuite) });
      await videos.addVersion({ id: randomUUID(), suiteId: videoSuite, taskId: videoTask, versionNo: 2, status: "running", videoPrompt: "视频",
        promptTemplateSnapshot: {}, inputSnapshot: {}, providerTaskId: actor.userId });
    });
    return { ...seeded, id, actor, cookie, request, plan, snapshot, listing, creator, generatedId, hook, card, origins, videoSuite, videoTask, videoVersion };
  }));
  assert.equal(new Set(spaces.map(s => s.id)).size, 3);
  const resumed = await videos.listInFlightVersions(suites);
  assert.deepEqual(resumed.map(v => v.ownerUserId).sort(), spaces.map(s => s.actor.userId).sort());
  for (const own of spaces) {
    const { request } = own;
    const list = (path: string) => request("GET", path).then(res => data<{ items: { id: string; isBuiltin?: boolean }[] }>(res).items);
    assert.deepEqual((await list("/api/viral-video/creators?scope=mine")).map(c => c.id).sort(), [own.creator.id, own.generatedId].sort());
    const [system] = await list("/api/viral-video/creators?scope=system");
    assert.equal((await request("GET", "/api/viral-video/creators/" + system.id + "/thumbnail")).status, 200);
    const hookPage = data<{ items: { id: string; isBuiltin: boolean; categoryCode: string }[]; categories: { code: string; count: number }[] }>(
      await request("GET", "/api/viral-video/hooks?limit=50"));
    const hooks = hookPage.items;
    for (const category of hookPage.categories) {
      assert.equal(category.count, hooks.filter(hook => hook.categoryCode === category.code).length);
    }
    const hookPreview = await app.request("GET", "/api/viral-video/hooks/" + own.hook.id + "/video", {
      headers: { ...own.cookie, range: "bytes=0-3" },
    });
    assert.equal(hookPreview.status, 206);
    assert.equal((await buffer(hookPreview.stream!)).toString(), own.actor.userId.slice(0, 4));
    const builtin = hooks.find(h => h.isBuiltin)!;
    const submitted = data<{ creatorSnapshot: { id: string }; hookSnapshot: { id: string } }>(await request("POST", "/api/viral-video", {
      creatorId: system.id, hookId: builtin.id, productImages: [png.toString("base64")], sellingPoints: "便携",
      market: "china", language: "zh-Hans", platformRatio: "douyin-9:16", durationSeconds: 5, resolution: "768P",
      creationMode: "viral_type", viralTypes: { demo: 1 }, needPostCopy: true,
    }), 201);
    assert.equal(submitted.creatorSnapshot.id, system.id);
    assert.equal(submitted.hookSnapshot.id, builtin.id);
    const videoPath = "/api/viral-video/" + own.videoSuite + "/tasks/" + own.videoTask + "/versions/" + own.videoVersion + "/video";
    const preview = await app.request("GET", videoPath, { headers: { ...own.cookie, range: "bytes=0-5" } });
    assert.equal(preview.status, 206);
    assert.equal((await buffer(preview.stream!)).toString(), own.videoSuite.slice(0, 6));
    if (own.actor.role !== "admin") {
      assert.equal((await request("DELETE", "/api/viral-video/creators/" + system.id)).status, 403);
      assert.equal((await request("PATCH", "/api/viral-video/hooks/" + builtin.id, { name: "更新" })).status, 403);
    }
    assert.deepEqual(data<{ id: string }[]>(await request("GET", "/api/suites?view=canvas")).map(s => s.id), [own.id]);
    const feed = data<{ items: { suite: { id: string } }[] }>(await request("GET", "/api/suites/feed?origin=canvas"));
    assert.deepEqual(feed.items.map(item => item.suite.id), [own.id]);
    assert.deepEqual((await list("/api/viral-video/hooks?limit=50")).filter(h => !h.isBuiltin).map(h => h.id), [own.hook.id]);
    assert.deepEqual(data<{ id: string }[]>(await request("GET", "/api/reverse-plans")).map(p => p.id), [own.plan.id]);
    const editorTasks = data<{ task: { id: string } }[]>(await request("GET", "/api/image-editor/tasks"));
    assert.deepEqual(editorTasks.map(entry => entry.task.id), [own.childId]);
    for (const path of [
      "/api/suites/" + own.id + "/input-images/" + own.inputId + "/original",
      "/api/suites/" + own.id + "/input-images/" + own.inputId + "/base-versions/" + own.baseId.slice(5) + "/preview",
      "/api/suite-tasks/" + own.taskId + "/versions/" + own.versionId + "/preview",
      "/api/image-editor/tasks/" + own.childId + "/versions/" + own.editId + "/preview",
    ]) assert.equal((await request("GET", path)).raw?.toString(), own.id, path);
    const readsBeforeForbiddenRequests = channelReads;
    for (const path of ["/api/generation-batches/bad-id", "/api/plan-attempts/bad-id", "/api/reverse-plans/bad-id"]) {
      assert.equal((await request("GET", path)).status, 404, path);
    }
    assert.equal((await request("POST", "/api/suites/one-click-generate", { cloneFrom: "bad-id" })).status, 404);
    for (const other of spaces.filter(s => s !== own)) {
      const hidden = async (method: string, path: string, body?: unknown, expectedCode?: string) => {
        const response = await request(method, path, body);
        assert.equal(response.status, 404, method + " " + path);
        if (expectedCode) {
          assert.ok("error" in response.body);
          assert.equal(response.body.error.code, expectedCode);
        }
      };
      for (const s of [other, ...other.origins]) await hidden("GET", "/api/suites/" + s.id);
      for (const missing of [false, true]) {
        emptyChannels = missing;
        for (const suffix of ["/category-prompts", "/plan/category-prompts"]) {
          await hidden("POST", "/api/suites/" + own.id + suffix, { planSnapshotId: other.snapshot.id }, "CATEGORY_PROMPT_NOT_CONFIRMED");
        }
        const foreignImage = { suiteId: own.id, inputImageIds: [own.inputId, other.inputId] };
        await hidden("POST", "/api/aplus", foreignImage, "APLUS_INVALID_INPUT_IMAGES");
        await hidden("POST", "/api/aplus", { inputImageIds: [other.inputId] }, "APLUS_INVALID_INPUT_IMAGES");
        await hidden("POST", "/api/aplus/" + own.origins[2].id + "/replan", foreignImage, "APLUS_INVALID_INPUT_IMAGES");
        await hidden("POST", "/api/aplus/" + own.origins[2].id + "/replan", { inputImageIds: [other.inputId] }, "APLUS_INVALID_INPUT_IMAGES");
      }
      emptyChannels = false;
      const base = "/api/suites/" + other.id;
      for (const suffix of ["/structure-plan", "/workbench", "/delivery/export", "/input-images/" + other.inputId + "/original",
        "/input-images/" + other.inputId + "/base-versions/" + other.baseId.slice(5) + "/preview"]) await hidden("GET", base + suffix);
      await hidden("PATCH", "/api/suite-tasks/" + own.taskId, { sourceInputImageId: other.inputId });
      await hidden("POST", "/api/aplus", { suiteId: other.id });
      await hidden("POST", "/api/aplus/ai-write", { suiteId: other.id });
      await hidden("POST", "/api/listing-copies", { sourceSuiteId: other.id });
      await hidden("POST", "/api/suite-tasks/" + own.taskId + "/generation", { editSourceVersionId: other.versionId });
      await hidden("POST", "/api/tasks/" + other.taskId + "/generate", { redrawMode: "from_original" }, "INVALID_SUITE_TASK");
      await hidden("POST", "/api/tasks/" + other.taskId + "/generate", { repairPreset: "invalid" }, "INVALID_SUITE_TASK");
      await hidden("POST", "/api/tasks/" + own.taskId + "/generate", { editSourceVersionId: other.versionId, redrawMode: "from_original" });
      await hidden("PATCH", "/api/viral-video/" + own.videoSuite + "/tasks/" + own.videoTask + "/current-version", { versionId: other.videoVersion });
      const editPath = "/api/image-editor/sessions/" + own.taskId;
      const source = { sourceCardId: own.taskId, sourceVersionId: own.versionId, parentVersionId: own.versionId };
      data(await request("POST", editPath + "/operations", { operation: { ...source, operationId: "restore", type: "restore_product",
        order: 1, summary: "还原商品", payload: { referenceObjectKeys: [other.objectKey] } } }));
      await hidden("POST", editPath + "/submit", { ...source, tool: "restore_product", operationIds: ["restore"] });
      await hidden("PATCH", base, { name: "不可编辑" });
      await hidden("DELETE", base);
      await hidden("GET", "/api/suite-tasks/" + other.taskId + "/versions/" + other.versionId + "/preview");
      await hidden("GET", "/api/generation-batches/" + other.batchId);
      await hidden("GET", "/api/listing-copies/" + other.listing.id);
      await hidden("GET", "/api/aplus/" + other.origins[2].id + "/long-image");
      await hidden("GET", "/api/replicas/" + other.origins[1].id + "/studio-state");
      const video = "/api/viral-video/" + other.videoSuite;
      await hidden("GET", video + "/export.zip");
      await hidden("GET", video + "/tasks/" + other.videoTask + "/versions/" + other.videoVersion + "/video");
      await hidden("GET", "/api/reverse-plans/" + other.plan.id);
      await hidden("PATCH", "/api/reverse-plans/" + other.plan.id, { mode: "detail" });
      assert.equal((await request("PATCH", "/api/reverse-plans/" + own.plan.id, { mode: "detail" })).status, 410);
      await hidden("POST", "/api/reverse-plans/" + own.plan.id + "/canvas-imports", { targetSuiteId: other.id });
      await hidden("GET", "/api/image-editor/tasks/" + other.childId);
      await hidden("GET", "/api/image-editor/tasks/" + other.childId + "/versions/" + other.editId + "/preview");
      await hidden("POST", "/api/image-editor/sessions/" + own.taskId + "/ocr", { sourceVersionId: other.versionId });
      await hidden("POST", "/api/image-editor/sessions/" + other.childId + "/operations", {});
      await hidden("POST", "/api/image-editor/attempts/" + other.editAttemptId + "/retry");
      for (const path of ["/api/aplus", "/api/aplus/ai-write", "/api/replicas", "/api/viral-video", "/api/viral-video/ai-write"])
        await hidden("POST", path, { productCardId: other.card.id });
      await hidden("POST", "/api/suites/one-click-generate", { config: { productCardId: other.card.id } });
      for (const path of ["/api/viral-video", "/api/viral-video/ai-write"]) {
        await hidden("POST", path, { creatorId: other.creator.id });
        await hidden("POST", path, { hookId: other.hook.id });
      }
      await hidden("GET", "/api/viral-video/creators/" + other.creator.id + "/image");
      await hidden("DELETE", "/api/viral-video/creators/" + other.creator.id);
      await hidden("GET", "/api/viral-video/creators/" + other.generatedId + "/thumbnail");
      await hidden("POST", "/api/viral-video", { creatorId: other.generatedId });
      await hidden("GET", "/api/viral-video/hooks/" + other.hook.id + "/video");
      await hidden("GET", "/api/viral-video/hooks/" + other.hook.id + "/cover");
      await hidden("PATCH", "/api/viral-video/hooks/" + other.hook.id, { name: "隐藏" });
      await hidden("DELETE", "/api/viral-video/hooks/" + other.hook.id);
    }
    assert.equal(channelReads, readsBeforeForbiddenRequests);
  }
  assert.equal(calls.length, 0);
  const results = await Promise.all(spaces.map(async own => {
    const base = "/api/image-editor/sessions/" + own.taskId;
    const source = { sourceCardId: own.taskId, sourceVersionId: own.versionId, parentVersionId: own.versionId };
    data(await own.request("POST", base + "/operations", { operation: { ...source, operationId: "edit", type: "re_edit",
      order: 1, summary: "调整", payload: { prompt: "调整背景" } } }));
    const body = { ...source, tool: "re_edit", operationIds: ["edit"] };
    const { childTask } = data<{ childTask: { id: string; sourceCardId: string } }>(await own.request("POST", base + "/submit", body), 202);
    assert.equal(childTask.sourceCardId, own.taskId);
    assert.equal(data<{ childTask: { id: string } }>(await own.request("POST", base + "/submit", body)).childTask.id, childTask.id);
    for (let i = 0; i < 100; i++) {
      if ((await editor.listVersions(childTask.id)).length) return childTask.id;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("编辑版本未落盘");
  }));
  assert.equal(new Set(results).size, 3);
  assert.deepEqual(calls.sort(), spaces.map(s => s.actor.userId).sort());
  // Use the normal authenticated generation route with a local image provider.
  const generationOwners: Array<string | null> = [];
  const generator = createSuiteStudioApp({ authService: sessions.service, repository: suites, taskRepository: tasks, storage,
    provider: { async edit() { generationOwners.push(workspaceOwnerId()); return { bytes: png, mimeType: "image/png" }; } },
  });
  const generated = await Promise.all(spaces.slice(0, 2).map(async own => {
    const submit = () => generator.request("POST", "/api/suite-tasks/" + own.taskId + "/generation",
      { headers: { ...own.cookie, "idempotency-key": "same-image-key" } });
    const { batchId } = data<{ batchId: string }>(await submit(), 202);
    const batch = await waitUntil(() => tasks.getBatch(batchId), row => !!row && row.status !== "running", 5000);
    assert.equal(batch?.suiteId, own.id);
    assert.equal(batch?.status, "completed");
    assert.equal(data<{ batchId: string }>(await submit()).batchId, batchId);
    const version = (await tasks.listTaskVersions(own.taskId)).versions.find(row => row.id !== own.versionId);
    assert.ok(version);
    const path = "/api/suite-tasks/" + own.taskId + "/versions/" + version.id + "/preview";
    assert.equal((await own.request("GET", path)).status, 200);
    assert.equal((await spaces.find(other => other.id !== own.id)!.request("GET", path)).status, 404);
    return batchId;
  }));
  assert.equal(new Set(generated).size, 2);
  assert.deepEqual(generationOwners.sort(), spaces.slice(0, 2).map(s => s.actor.userId).sort());
  await generator.dispose();
  await app.dispose();
}
