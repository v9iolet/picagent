import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "minio";
import { MinioStorage } from "@picagent/core/storage/minio-storage";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { DashScopeLlmClient } from "@picagent/core/providers/dashscope-llm-client";
import type { VideoProvider } from "@picagent/core/types";
import { trace } from "@opentelemetry/api";
import { initializeObservability, shutdownObservability } from "@picagent/core/observability";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { MemoryListingRepository } from "@picagent/core/listing-copy";
import { listingGenerationKey, listingOperations } from "@picagent/core/listing-copy-generation";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { BullMQQueueAdapter } from "@picagent/core/queue/bullmq";
import { MemoryPlatformRepository } from "@picagent/core/repositories/memory-platform-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { redisFixture as fixture, checkMetrics, payload, until } from "./queue-fixture.js";
import { createRoleSessions } from "./role-sessions-fixture.js";

import { resolveRequestActor, runWithRequestActor } from "@picagent/core/auth/request-actor";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemoryCategoryPromptRepository } from "@picagent/core/repositories/memory-category-prompt-repository";
import { MemoryReverseRepository } from "@picagent/core/repositories/memory-reverse-repository";
import { MemoryReplicaRepository } from "@picagent/core/repositories/memory-replica-repository";
import { MemoryImageEditorRepository, ImageEditorService } from "@picagent/core/image-editor";
import { createImageEditorApi } from "@picagent/api/image-editor-api";
import { createStudioServices } from "@picagent/core/services/studio-services";
import { GptImageProvider } from "@picagent/core/providers/gpt-image-provider";
import { ModelSettings } from "@picagent/core/model-settings";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { verifyGenerationConcurrency } from "./image-generation-concurrency.js";

const skip = process.env.REDIS_CONTRACT_TEST !== "1";
test("listing-copy goes from authenticated API through Redis to a separate Worker with W3C trace and metadata only", { skip }, async t => {
  const enabled = process.env.OBSERVABILITY_ENABLED;
  process.env.OBSERVABILITY_ENABLED = "false";
  initializeObservability(null);
  t.after(async () => {
    await shutdownObservability();
    if (enabled === undefined) delete process.env.OBSERVABILITY_ENABLED;
    else process.env.OBSERVABILITY_ENABLED = enabled;
  });
  const { producer, worker, job } = await fixture(t);
  const { service, reader } = await createRoleSessions();
  const jobs = new MemoryListingRepository(), storage = new MemoryStorage(), prompts = new MemoryPromptRepository();
  const [template] = await prompts.importRecords([parseNormalizedPromptMarkdown(
    await readFile("prompt/normalized/general-listing-copy.md", "utf8"), "general-listing-copy",
  )]);
  await prompts.publishVersion(template.templateVersionId);
  const app = createSuiteStudioApp({
    authService: service, storage, repository: new MemorySuiteRepository(), listingRepository: jobs, queue: producer,
  });
  t.after(() => app.dispose());
  const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: "blue" } }).png().toBuffer();
  const root = "/api/listing-copies";
  const upload = await app.request("POST", root + "/draft/input-images", {
    headers: reader, body: { filename: "product.png", mimeType: "image/png", bytes },
  });
  assert.equal(upload.status, 201);
  assert.ok("data" in upload.body);
  const id = (upload.body.data as { id: string }).id;
  const traceId = "12345678901234567890123456789012";
  const result = await app.fastify.inject({
    method: "POST", url: root + "/" + id + "/generate",
    headers: { ...reader, traceparent: "00-" + traceId + "-1234567890123456-01" }, payload: { platform: "amazon" },
  });
  assert.equal(result.statusCode, 202);
  const { data: running, requestId } = result.json();
  const key = listingGenerationKey(id, running.revision);
  assert.equal(await producer.hasPendingJob("llm-plan", key), true);
  assert.equal((await producer.getQueueMetrics())["llm-plan"].waiting, 1);
  const stored = await job("llm-plan", key);
  assert.equal(stored.name, "listing-copy");
  assert.ok(!JSON.stringify(stored).includes(bytes.toString("base64")));
  assert.doesNotMatch(JSON.stringify(stored), /Buffer|product\.png|base64/);
  const data = JSON.parse(stored.data);
  assert.deepEqual(Object.keys(data).sort(), ["idempotencyKey", "jobId", "ownerUserId", "requestId", "traceContext", "versionId"]);
  assert.equal(data.requestId, requestId);
  assert.equal(data.jobId, id);
  assert.match(data.traceContext.traceparent, new RegExp(traceId));
  let calls = 0;
  listingOperations({
    jobs, storage, prompts,
    platforms: new MemoryPlatformRepository([{
      code: "amazon", name: "Amazon", marketScope: "overseas", mainImageBackground: "flexible", mainImageStrategy: "",
      galleryStrategy: "", textStrategy: "", modelStrategy: "", sourceNote: "", sortOrder: 1,
      listingCopyRules: { titleMaxLength: 80, maxBulletPoints: 5, supportsSearchTerms: true, forbiddenWords: [] },
    }]),
    vision: async () => ({
      provider: "test", model: "fixture", isFake: true,
      async generatePlan(input) {
        calls++;
        assert.equal(workspaceOwnerId(), data.ownerUserId);
        assert.equal(trace.getActiveSpan()?.spanContext().traceId, traceId);
        assert.equal(input.requestId, requestId);
        assert.deepEqual(input.visionImages?.[0].bytes, bytes);
        if (calls === 1) throw new Error("LLM_HTTP_503");
        return { title: "杯子", bulletPoints: [] };
      },
    }),
  }).register(worker);
  await worker.startWorkers();
  await until(async () => (await producer.getQueueMetrics())["llm-plan"].completed === 1);
  assert.equal(calls, 2);
  const detail = await app.fastify.inject({ url: root + "/" + id, headers: reader });
  const saved = detail.json().data;
  assert.equal(saved.status, "succeeded");
  assert.equal(saved.versions.length, 1);
  assert.equal(saved.versions[0].id, data.versionId);
  assert.equal(saved.versions[0].promptSnapshot.templateVersionId, template.templateVersionId);
});

test("BullMQ deduplicates unsafe keys, rejects null and missing owners and exposes live admin metrics", { skip }, async t => {
  const { producer, worker, job, redis, jobKey } = await fixture(t);
  let calls = 0;
  worker.register("video-poll", "poll", async () => { calls++; });
  // Simulate a job from an older producer that bypassed the current enqueue validator.
  await producer.enqueue("video-poll", "poll", payload("missing"));
  await redis.hset(jobKey("video-poll", "missing"), "data", JSON.stringify({
    idempotencyKey: "missing", requestId: "legacy",
  }));
  await worker.startWorkers();
  const data = payload("poll:abc/1 ?#");
  await Promise.all([1, 2, 3].map(() => producer.enqueue("video-poll", "poll", data)));
  await producer.enqueue("video-poll", "poll", { ...payload("invalid"), ownerUserId: null });
  await until(async () => {
    const counts = (await producer.getQueueMetrics())["video-poll"];
    return counts.completed === 1 && counts.failed === 2;
  });
  await producer.enqueue("video-poll", "poll", data);
  for (const key of ["invalid", "missing"]) {
    const failed = await job("video-poll", key);
    assert.match(failed.failedReason, /ownerUserId/);
    assert.equal(failed.atm, "1");
  }
  await checkMetrics(producer);
  assert.equal(calls, 1);
});

test("BullMQ retries 429 and network timeouts exponentially and stops on content rejection", { skip }, async t => {
  const { producer, worker, job } = await fixture(t);
  const attempts: number[] = [];
  let rejected = 0;
  worker.register("video-submit", "render", async data => {
    if (data.idempotencyKey === "reject") {
      rejected++;
      throw Object.assign(new Error("CONTENT_SAFETY: data:image/png;base64,AAAA"), { status: 400 });
    }
    attempts.push(Date.now());
    if (attempts.length === 1) throw Object.assign(new Error("rate limited"), { status: 429 });
    if (attempts.length === 2) throw new Error("LLM_TIMEOUT");
  });
  await worker.startWorkers();
  for (const key of ["transient", "reject"]) await producer.enqueue("video-submit", "render", payload(key));
  await until(async () => {
    const counts = (await producer.getQueueMetrics())["video-submit"];
    return counts.completed === 1 && counts.failed === 1;
  });
  assert.equal(rejected, 1);
  assert.doesNotMatch(JSON.stringify(await job("video-submit", "reject")), /base64/);
  assert.equal(attempts.length, 3);
  assert.ok(attempts[1] - attempts[0] >= 70);
  assert.ok(attempts[2] - attempts[1] >= 145);
  const opts = JSON.parse((await job("video-submit", "transient")).opts);
  assert.deepEqual(opts.backoff, { type: "exponential", delay: 75 });
  assert.deepEqual(opts.removeOnComplete, { count: 500, age: 86400 });
  assert.deepEqual(opts.removeOnFail, { count: 1000, age: 604800 });
});

test("BullMQ close waits for active handlers and leaves completed results in Redis", { skip }, async t => {
  const { producer, worker } = await fixture(t);
  let release!: () => void;
  const write = new Promise<void>(resolve => { release = resolve; });
  let persisted = false;
  worker.register("llm-plan", "save", async () => {
    await write;
    persisted = true;
  });
  await worker.startWorkers();
  await producer.enqueue("llm-plan", "save", payload("shutdown"));
  try {
    await until(async () => (await producer.getQueueMetrics())["llm-plan"].active === 1);
    const stopped = worker.close().then(() => assert.equal(persisted, true));
    await new Promise(resolve => setTimeout(resolve, 40));
    release();
    await stopped;
    assert.equal((await producer.getQueueMetrics())["llm-plan"].completed, 1);
  } finally {
    release();
  }
});

test("BullMQ delayed polls and rate-limited Flow children converge even on a failed child", { skip }, async t => {
  const { producer, worker } = await fixture(t);
  const events: string[] = [];
  const started: number[] = [];
  worker.register("image-gen", "image", async data => {
    started.push(Date.now());
    events.push(data.idempotencyKey);
    if (data.idempotencyKey === "bad") throw new Error("INVALID_INPUT");
  });
  worker.register("llm-plan", "parent", async () => { events.push("joined"); });
  let polled = 0;
  worker.register("video-poll", "poll", async () => { polled = Date.now(); });
  const now = Date.now();
  await producer.enqueueDelayed("video-poll", "poll", payload("late"), 150);
  assert.equal((await producer.getQueueMetrics())["video-poll"].delayed, 1);
  await producer.enqueueFlow({ queue: "llm-plan", name: "parent", data: payload("join") },
    ["good", "bad"].map(key => ({ queue: "image-gen", name: "image", data: payload(key) })));
  await worker.startWorkers();
  await until(async () => polled > 0 && events.length === 3);
  assert.ok(polled - now >= 145);
  assert.ok(started[1] - started[0] >= 95);
  assert.equal(events.at(-1), "joined");
  assert.equal((await producer.getQueueMetrics())["image-gen"].failed, 1);
});

test("A+ confirmation, base refinement and editor retries run in a separate Redis worker", { skip }, async t => {
  const queues = await fixture(t, false);
  await verifyGenerationConcurrency(new MemorySuiteRepository(), new MemoryTaskRepository(), new MemoryPipelineRepository(),
    new MemoryPromptRepository(), new MemoryImageEditorRepository(), queues);
  await until(async () => (await queues.producer.getQueueMetrics())["image-gen"].completed === 7);
});

test("two workers share an image limit of two across three accounts and survive API restart", { skip }, async t => {
  const { worker, producer, config } = await fixture(t, true, true);
  const second = await BullMQQueueAdapter.connect(config);
  const sessions = await createRoleSessions();
  const repository = new MemorySuiteRepository(), storage = new MemoryStorage(), taskRepository = new MemoryTaskRepository();
  const modelSettings = new ModelSettings({
    async read() {
      const id = workspaceOwnerId()!;
      return { channels: [{ id, name: id, baseUrl: "https://offline.invalid", apiKey: id, models: [{ id, capability: "image", protocol: "openai-images" }] }],
        preferences: { image: { channelId: id, modelId: id }, vision: null, video: null } };
    },
    async update() { throw new Error("read only"); },
  });
  const deps = { repository, storage, taskRepository, modelSettings, authService: sessions.service };
  const makeApi = () => createSuiteStudioApp({ ...deps, queue: producer });
  let app = makeApi();
  const release = Promise.withResolvers<void>();
  const assets = new Map<string, Buffer>();
  let inFlight = 0, peak = 0, calls = 0;
  t.mock.method(GptImageProvider.prototype, "edit", async request => {
    const owner = workspaceOwnerId()!;
    assert.equal(request.model, owner);
    assert.deepEqual(request.image, assets.get(owner));
    peak = Math.max(peak, ++inFlight);
    calls++;
    await release.promise;
    await new Promise(resolve => setTimeout(resolve, 25));
    inFlight--;
    return { bytes: request.image, mimeType: "image/png" };
  });
  try {
    const users = [sessions.reader, sessions.admin, await sessions.addReader("third")];
    const suites = await Promise.all(users.map(async (headers, i) => {
      const actor = await resolveRequestActor(sessions.service, headers);
      assert.ok(actor.kind === "user");
      const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: ["red","green","blue"][i] } }).png().toBuffer();
      assets.set(actor.userId, bytes);
      const suite = await runWithRequestActor(actor, () => repository.createSuite("workspace"));
      const result = await app.upload(suite.id, { bytes, filename: "source.png", mimeType: "image/png" }, headers);
      assert.equal(result.status, 201);
      for (let n = 0; n < 2; n++) await taskRepository.createCustomTask({
        suiteId: suite.id, title: "card", purpose: "test", promptDraft: "paint", imageType: "main",
        planSnapshotId: null, sourceInputImageId: result.body.data.id, generationParams: {},
      });
      return suite;
    }));
    for (const queue of [worker, second]) {
      createStudioServices({ ...deps, queue }, "worker");
      await queue.startWorkers();
    }
    const receipts = await Promise.all(suites.map((suite, i) => app.request("POST", "/api/suites/" + suite.id + "/generation", {
      headers: { ...users[i], "idempotency-key": "same" }, body: {},
    })));
    for (const response of receipts) assert.equal(response.status, 202, JSON.stringify(response.body));
    await until(async () => inFlight >= 2);
    await app.dispose();
    app = makeApi();
    assert.equal((await app.request("GET", "/api/suites/" + suites[0].id + "/workbench", { headers: users[1] })).status, 404);
    assert.equal((await producer.getQueueMetrics())["image-gen"].active, 2);
    release.resolve();
    await until(async () => (await producer.getQueueMetrics())["image-gen"].completed === 6);
    assert.equal(peak, 2);
    assert.equal(calls, 6);
    for (const receipt of receipts) assert.equal((await taskRepository.getBatch(receipt.body.data.batchId))?.status, "completed");
  } finally {
    release.resolve();
    await second.close();
    await app.dispose();
  }
});

test("one-click suite, replica, masked editor and historical reverse use ID-only jobs and converge", { skip }, async t => {
  const { worker, producer, redis, config } = await fixture(t);
  const { service, reader } = await createRoleSessions();
  const actor = await resolveRequestActor(service, reader);
  assert.ok(actor.kind === "user");
  const repository = new MemorySuiteRepository(), storage = new MemoryStorage(), prompts = new MemoryPromptRepository();
  const pipelines = new MemoryPipelineRepository(), tasks = new MemoryTaskRepository();
  const reverse = new MemoryReverseRepository(), edits = new MemoryImageEditorRepository();
  for (const name of ["general-structure-plan-groups", "general-category-prompt-groups", "replica-high"]) {
    const [version] = await prompts.importRecords([parseNormalizedPromptMarkdown(
      await readFile("prompt/normalized/" + name + ".md", "utf8"), name,
    )]);
    await prompts.publishVersion(version.templateVersionId);
  }
  const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: "navy" } }).png().toBuffer();
  const image = { bytes, mimeType: "image/png", width: 64, height: 64 };
  let rendered = 0;
  const deps: StudioDependencies = {
    repository, storage, authService: service, taskRepository: tasks, pipelineRepository: pipelines, promptRepository: prompts,
    planRepository: new MemoryPlanRepository(), categoryPromptRepository: new MemoryCategoryPromptRepository(),
    replicaRepository: new MemoryReplicaRepository(), reverseRepository: reverse,
    provider: { async edit() {
      assert.equal(workspaceOwnerId(), actor.userId);
      rendered++;
      if (rendered === 2) throw new Error("INVALID_PROVIDER_RESPONSE");
      return image;
    } },
    llmClient: {
      provider: "test", model: "offline", isFake: true,
      async generatePlan(input) {
        assert.equal(workspaceOwnerId(), actor.userId);
        const [id] = input.inputImageIds;
        if (input.dynamicInput.referenceImageId) return { schemaVersion: "reverse-prompt-v1", referenceImageId: id, prompt: "反推结果" };
        return {
          schemaVersion: "suite-structure-plan-v2", status: "READY_FOR_REVIEW", detailImageCount: 0,
          mainAllocation: { category: "main", count: 2, reason: "主图", sourceImageIds: [id], factRefs: [], missingFacts: [] },
          categoryAllocations: JSON.parse(String(input.dynamicInput.selected_detail_categories)).map((category: string) =>
            ({ category, requirement: "optional", count: 0, reason: "", sourceImageIds: [id], factRefs: [], missingFacts: [] })),
          globalStyleCard: { promptPrefix: "统一" },
        };
      },
      async generateCategoryPrompt(input) {
        assert.equal(workspaceOwnerId(), actor.userId);
        return { schemaVersion: "suite-category-prompt-v1", category: "main", items: [1, 2].map(n => ({
          stableId: "main-" + n, category: "main", title: "主图", purpose: "展示商品", referenceImageIds: input.inputImageIds,
          factRefs: [], prompt: "生成", allowsTextOverlay: "no", textContent: [], aspectRatio: "1:1", suggestedParams: {},
        })) };
      },
      async generateReplicaPrompts(input) {
        assert.equal(workspaceOwnerId(), actor.userId);
        return { schemaVersion: "replica-prompt-v1", taskName: "杯子", sharedStyle: null,
          items: input.references.map(ref => ({ referenceId: ref.referenceId, prompt: "杯子棚拍",
            visualStructure: { composition: "居中", lighting: "柔光", palette: "银灰", layout: "上文下图", textBlocks: [] }, copy: [] })) };
      },
    },
  };
  let mask: Buffer | undefined;
  let editCalls = 0;
  const makeEditor = () => new ImageEditorService(edits, {
    name: "fake", version: "1", capabilitiesVersion: "1",
    capabilities: () => ({ imageToImage: true, redraw: true, currentVersionInput: true }),
    async edit(command) {
      assert.equal(workspaceOwnerId(), actor.userId);
      const storedMask = (await storage.get(command.operations[0].payload.mask.objectKey))?.bytes;
      if (++editCalls === 1) {
        mask = storedMask;
        throw Object.assign(new Error("IMAGE_PROVIDER_FAILED"), { httpStatus: 429 });
      }
      assert.deepEqual(storedMask, mask);
      return image;
    },
  }, storage, async () => image);
  const editor = makeEditor();
  const api = createSuiteStudioApp({ ...deps, queue: producer, imageEditorApi: createImageEditorApi(editor) });
  t.after(() => api.dispose());
  const workerServices = createStudioServices({ ...deps, queue: worker, editor: makeEditor() }, "worker");
  await worker.startWorkers();
  const suite = await runWithRequestActor(actor, () => repository.createSuite("杯子"));
  const upload = await api.upload(suite.id, { bytes, mimeType: "image/png", filename: "source.png" }, reader);
  assert.equal(upload.status, 201);
  const post = (path: string, body: object) => api.request("POST", path, { headers: { ...reader, "idempotency-key": randomUUID() }, body });
  const result = await post("/api/suites/one-click-generate", { suiteId: suite.id, config: {
    mode: "custom", platform: "淘宝", counts: { main: 2, selling_points: 0, lifestyle: 0, other: 0 },
  } });
  assert.equal(result.status, 202, JSON.stringify(result.body));
  const terminal = async (id: string) => {
    await until(async () => (await pipelines.getLatestRun(id))?.status !== "running");
    return pipelines.getLatestRun(id);
  };
  const run = await terminal(suite.id);
  assert.equal(run?.status, "partial_failed", JSON.stringify(run));
  assert.equal(run?.errorCode, "INVALID_GENERATED_IMAGE");
  assert.equal(rendered, 2);

  const replica = await post("/api/replicas", {
    references: [{ filename: "ref.png", mimeType: "image/png", bytesBase64: bytes.toString("base64") }],
    products: [], sceneType: "ecommerce_product", cloneLevel: "high", styleUnified: false, language: "zh", ratio: "1:1", size: "1K",
  });
  assert.equal(replica.status, 201, JSON.stringify(replica.body));
  const replicaRun = await terminal(replica.body.data.suiteId);
  assert.equal(replicaRun?.status, "completed", JSON.stringify(replicaRun));
  const [card] = await tasks.listTasks(replicaRun.suiteId);
  const [version] = (await tasks.listTaskVersions(card.id)).versions;
  const submitted = await runWithRequestActor(actor, async () => {
    const source = { sourceCardId: card.id, sourceVersionId: version.id };
    await editor.upsertOperation({ sessionId: card.id, operation: { ...source, parentVersionId: version.id, type: "redraw",
      operationId: "mask", order: 1, summary: "重绘", payload: { prompt: "局部重绘",
        strokes: [{ points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }], width: 0.1 }] } } });
    return editor.submit({ sessionId: card.id, idempotencyKey: "edit", ...source, tool: "redraw" });
  });
  await until(async () => (await edits.getAttempt(submitted.attempt.id))?.status === "succeeded");
  assert.equal(editCalls, 2);
  assert.equal((await edits.listVersions(submitted.childTask.id)).length, 1);
  assert.ok(mask?.length);
  const [sourceTemplate] = await prompts.listPublished("structure_plan");
  const template = await prompts.getVersion(sourceTemplate.templateVersionId);
  const templateVersionId = randomUUID(), refId = randomUUID(), createdAt = new Date().toISOString();
  const getVersion = prompts.getVersion.bind(prompts);
  t.mock.method(prompts, "getVersion", async id => id === templateVersionId
    ? { ...template, templateVersionId, stage: "reverse_prompt", applicability: { targetType: "main" }, status: "retired" } : getVersion(id));
  await runWithRequestActor(actor, async () => {
    const { plan } = await reverse.createPlan();
    const objectKey = "reference/" + refId;
    await storage.put({ key: objectKey, bytes, contentType: image.mimeType });
    await reverse.savePlan({ ...plan, references: [{ id: refId, planId: plan.id, ordinal: 1, filename: "ref.png",
      mimeType: image.mimeType, sha256: "a".repeat(64), width: 64, height: 64, objectKey, thumbnailObjectKey: objectKey,
      templateVersionId, promptVersions: [], effectivePromptVersionId: null, createdAt,
      attempts: [{ id: randomUUID(), referenceId: refId, status: "running", retryOfAttemptId: null, templateVersionId, mode: "main",
        baselineReferenceId: null, requestSummary: {}, rawOutput: null, errorCode: null, errorMessage: null, promptVersionId: null, createdAt, completedAt: null }] }] });
    await workerServices.enqueueReverse(plan.id);
    await until(async () => (await reverse.getPlan(plan.id))?.references[0].promptVersions.length === 1);
  });
  const names = new Set<string>();
  for (const key of await redis.keys(config.prefix + ":*")) {
    if (!/:[a-f0-9]{64}$/.test(key)) continue;
    const stored = await redis.hgetall(key);
    const data = JSON.parse(stored.data);
    assert.equal(data.ownerUserId, actor.userId);
    assert.ok(data.requestId && data.idempotencyKey && data.traceContext.traceparent);
    if (data.suiteId === suite.id) assert.equal(data.requestId, result.body.requestId);
    names.add(stored.name);
    assert.doesNotMatch(JSON.stringify(stored), /base64|Buffer|objectKey|strokes|iVBORw0KGgo/);
    assert.ok(!stored.data.includes(bytes.toString("base64")) && !stored.data.includes(mask.toString("base64")));
  }
  assert.deepEqual([...names].sort(), ["image-edit", "image-settle", "replica-plan", "reverse-prompt", "suite-categories", "suite-plan", "task-image"]);
});

// Set MINIO_CONTRACT_PORT and MINIO_ROOT_USER/PASSWORD for an isolated local
// MinIO. Redis-only CI uses the same storage contract without another service.
async function videoStorage(t: TestContext) {
  if (!process.env.MINIO_CONTRACT_PORT) return new MemoryStorage();
  const client = new Client({
    endPoint: "127.0.0.1", port: Number(process.env.MINIO_CONTRACT_PORT), useSSL: false,
    accessKey: process.env.MINIO_ROOT_USER!, secretKey: process.env.MINIO_ROOT_PASSWORD!,
  });
  const bucket = "video-" + randomUUID();
  await client.makeBucket(bucket);
  t.after(async () => {
    for await (const object of client.listObjectsV2(bucket, "", true)) await client.removeObject(bucket, object.name);
    await client.removeBucket(bucket);
  });
  t.diagnostic("Reading back generated MP4 from MinIO");
  return new MinioStorage(client, bucket);
}

async function videoFixture(t: TestContext, timeout = 6000, interval = 240) {
  const queues = await fixture(t);
  const { producer, worker } = queues;
  const { service, reader } = await createRoleSessions();
  const actor = await resolveRequestActor(service, reader);
  assert.ok(actor.kind === "user");
  const repository = new MemorySuiteRepository();
  const repo = new MemoryViralVideoRepository();
  const runs = new MemoryPipelineRepository();
  const prompts = new MemoryPromptRepository();
  for (const name of ["script-plan", "rule-demo"]) {
    const file = "prompt/normalized/viral-video-" + name + ".md";
    const [row] = await prompts.importRecords([parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file)]);
    await prompts.publishVersion(row.templateVersionId);
  }
  const storage = await videoStorage(t);
  const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: "orange" } }).png().toBuffer();
  const movie = Buffer.from("fake-mp4-" + randomUUID());
  const received = { submits: 0, downloads: 0, queries: [] as number[], owners: [] as (string | null)[], pending: true };
  const modelSettings = new ModelSettings({
    async read() {
      const id = workspaceOwnerId()!;
      return { channels: [{ id, name: id, apiKey: "private-test-key", baseUrl: "https://offline.invalid",
        models: [{ id: "vision", capability: "vision", protocol: "openai-chat" }, { id: "minimax-h3", capability: "video", protocol: "openai-videos" }] }],
        preferences: { image: null, vision: { channelId: id, modelId: "vision" }, video: { channelId: id, modelId: "minimax-h3" } } };
    },
    async update() { throw Error("read only"); },
  });
  const plan = t.mock.method(DashScopeLlmClient.prototype, "generatePlan", async () => {
    received.owners.push(workspaceOwnerId());
    return { schemaVersion: "viral-video-plan-v1", batchTitle: "视频", items: [
      { slotIndex: 0, scriptType: "demo", title: "展示", storyboardSummary: "分镜", videoPrompt: "{{IMAGE_1}} 展示" },
    ] };
  });
  const videoProvider: VideoProvider = {
    async submitTask(request) {
      received.owners.push(workspaceOwnerId());
      received.submits++;
      assert.equal(request.images[0], "data:image/png;base64," + image.toString("base64"));
      return { providerTaskId: "paid", renderedPrompt: request.prompt, rawStatus: "submitted" };
    },
    async queryTask({ providerTaskId }) {
      received.owners.push(workspaceOwnerId());
      received.queries.push(Date.now());
      assert.equal(providerTaskId, "paid");
      return { status: received.pending ? "pending" : "completed" };
    },
    async downloadVideo() {
      received.owners.push(workspaceOwnerId());
      received.downloads++;
      return { bytes: movie, mimeType: "video/mp4" };
    },
  };
  const deps = { repository, modelSettings, storage, videoProvider, promptRepository: prompts, pipelineRepository: runs,
    viralVideoRepository: repo, videoTaskTimeoutMs: timeout, videoPollIntervalMs: interval };
  const app = createSuiteStudioApp({ ...deps, authService: service, queue: producer });
  t.after(() => app.dispose());
  const start = async (queue: BullMQQueueAdapter) => {
    const { viral } = createStudioServices({ ...deps, queue }, "worker");
    await viral.resumeInFlightViralVideoTasks();
    await queue.startWorkers();
  };
  const response = await app.fastify.inject({ method: "POST", url: "/api/viral-video", headers: reader, payload: {
    productImages: [image.toString("base64")], sellingPoints: "轻便", market: "china", language: "zh-Hans",
    platformRatio: "douyin-9:16", durationSeconds: 5, resolution: "768P", creationMode: "viral_type",
    viralTypes: { demo: 1 }, needPostCopy: false,
  } });
  assert.equal(response.statusCode, 201, response.payload);
  const { data: { suiteId }, requestId } = response.json();
  assert.equal((await producer.getQueueMetrics())["llm-plan"].waiting, 1);
  const status = async () => (await runs.getLatestRun(suiteId))?.status;
  const version = async () => (await repo.listVersions((await repo.listTasks(suiteId))[0].id))[0];
  const metrics = async () => (await producer.getQueueMetrics())["video-poll"];
  return { ...queues, worker, app, start, plan, received, repo, storage, image, movie, requestId,
    videoProvider, reader, owner: actor.userId, status, version, metrics, interval };
}

test("viral script → paid submit → short delayed polls survive worker replacement and persist one MP4", { skip }, async t => {
  const f = await videoFixture(t);
  const mark = f.repo.markSubmitted.bind(f.repo);
  let writes = 0;
  t.mock.method(f.repo, "markSubmitted", async v => {
    if (!writes++) throw new Error("temporary database outage");
    return mark(v);
  });
  await f.start(f.worker);
  await until(async () => {
    const m = await f.metrics();
    return m.completed === 1 && m.delayed === 1 && m.active === 0;
  });
  await f.worker.close();
  assert.equal(f.received.queries.length, 1);
  const before = await f.version();
  assert.equal(before.providerTaskId, "paid");
  assert.equal(writes, 2);
  await f.app.resumeInFlightViralVideoTasks();
  assert.equal((await f.metrics()).delayed, 1);
  const replacement = await BullMQQueueAdapter.connect(f.config);
  try {
    await f.start(replacement);
    await until(async () => (await f.metrics()).completed >= 2);
    f.received.pending = false;
    await until(async () => await f.status() === "completed" && (await f.metrics()).active === 0);
    const v = await f.version();
    assert.equal(v.status, "completed");
    assert.deepEqual((await f.storage.get(v.videoObjectKey!))?.bytes, f.movie);
    assert.deepEqual([f.plan.mock.callCount(), f.received.submits, f.received.downloads], [1, 1, 1]);
    assert.ok(f.received.owners.every(owner => owner === f.owner));
    const times = f.received.queries;
    assert.ok(times.length >= 3);
    assert.equal(times.length, (await f.metrics()).completed);
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= f.interval - 10);
    const names = new Set<string>();
    for (const key of await f.redis.keys(f.config.prefix + ":*")) {
      if (!/:[a-f0-9]{64}$/.test(key)) continue;
      const stored = await f.redis.hgetall(key);
      names.add(stored.name);
      const data = JSON.parse(stored.data);
      assert.equal(data.ownerUserId, f.owner);
      assert.equal(data.requestId, f.requestId);
      assert.ok(data.traceContext.traceparent && data.idempotencyKey);
      const json = JSON.stringify(stored);
      assert.doesNotMatch(json, /Buffer|base64|iVBORw0KGgo|private-test-key|fake-mp4|videoPrompt|renderedPrompt/);
      assert.ok(!json.includes(f.movie.toString("base64")));
      if (stored.name === "viral-poll") assert.ok(Number(stored.finishedOn) - Number(stored.processedOn) < f.interval);
    }
    assert.deepEqual([...names].sort(), ["viral-poll", "viral-script", "viral-submit"]);
  } finally { await replacement.close(); }
});

test("viral pending deadline fails the original version and settles the run", { skip }, async t => {
  const f = await videoFixture(t, 480, 180);
  await f.start(f.worker);
  await until(async () => await f.status() === "failed");
  const v = await f.version();
  assert.equal(v.errorCode, "VIDEO_TASK_TIMEOUT");
  assert.ok(Date.parse(v.completedAt!) >= Date.parse(v.submittedAt!) + 480);
  assert.deepEqual([f.received.submits, f.received.downloads], [1, 0]);
  assert.ok(f.received.queries.length > 0);
});

test("concurrent API and worker reconciliation only replace missing polls under the persisted owner", { skip }, async t => {
  const f = await videoFixture(t, 6000, 3000);
  await f.start(f.worker);
  await until(async () => (await f.metrics()).delayed === 1);
  await f.worker.close();
  const v = await f.version();
  const original = await f.repo.pollKey(v.id);
  assert.ok(original);
  await f.app.resumeInFlightViralVideoTasks();
  assert.equal(await f.repo.pollKey(v.id), original);
  const key = f.jobKey("video-poll", original);
  await f.redis.zrem(f.config.prefix + ":video-poll:delayed", key.split(":").at(-1)!);
  await f.redis.del(key);
  const replacement = await BullMQQueueAdapter.connect(f.config);
  try {
    const recover = f.app.resumeInFlightViralVideoTasks;
    await Promise.all([recover(), recover()]);
    await recover();
    const next = await f.repo.pollKey(v.id);
    assert.ok(next && next !== original);
    assert.equal((await f.metrics()).waiting, 1);
    assert.equal(JSON.parse((await f.job("video-poll", next)).data).ownerUserId, f.owner);
    f.received.pending = false;
    await f.start(replacement);
    await until(async () => await f.status() === "completed");
    assert.deepEqual([f.received.submits, f.received.queries.length, f.received.downloads], [1, 1, 1]);
  } finally { await replacement.close(); }
});

test("two workers enforce the global video-submit limit", { skip }, async t => {
  const { worker, producer, config } = await fixture(t);
  const next = await BullMQQueueAdapter.connect(config);
  const release = Promise.withResolvers<void>();
  let active = 0, peak = 0;
  try {
    for (const queue of [worker, next]) {
      queue.register("video-submit", "submit", async () => {
        peak = Math.max(peak, ++active);
        await release.promise;
        active--;
      });
      await queue.startWorkers();
    }
    const limit = config.concurrency["video-submit"];
    for (let i = 0; i < limit + 2; i++) await producer.enqueue("video-submit", "submit", payload("v" + i));
    await until(async () => active >= limit);
    await delay(60);
    assert.equal(peak, limit);
    release.resolve();
    await until(async () => (await producer.getQueueMetrics())["video-submit"].completed === limit + 2);
  } finally {
    release.resolve();
    await next.close();
  }
});

test("a retained failed manual takeover cannot swallow the replacement poll on restart", { skip }, async t => {
  const f = await videoFixture(t, 15_000, 10_000);
  await f.start(f.worker);
  await until(async () => (await f.metrics()).delayed === 1);
  const v = await f.version();
  const manual = `manual:${Date.now()}:${randomUUID()}:0`;
  assert.ok(await f.repo.changePollKey(v.id, await f.repo.pollKey(v.id), "active:" + manual));
  const change = t.mock.method(f.repo, "changePollKey", async () => { throw new Error("fetch failed"); });
  await f.producer.enqueue("video-poll", "viral-poll", {
    ...payload(manual), ownerUserId: f.owner, jobId: v.taskId, suiteId: v.suiteId, versionId: v.id,
  });
  await until(async () => (await f.metrics()).failed === 1);
  await f.worker.close();
  assert.equal(change.mock.callCount(), 3);
  change.mock.restore();
  const replacement = await BullMQQueueAdapter.connect(f.config);
  try {
    f.received.pending = false;
    await f.app.resumeInFlightViralVideoTasks();
    const next = await f.repo.pollKey(v.id);
    assert.ok(next?.startsWith("viral-poll:"));
    assert.equal(await f.producer.jobState("video-poll", manual), "terminal");
    assert.equal((await f.metrics()).waiting, 1);
    await f.start(replacement);
    await until(async () => await f.status() === "completed");
    assert.deepEqual([f.received.submits, f.received.queries.length, f.received.downloads], [1, 1, 1]);
  } finally { await replacement.close(); }
});

test("manual refresh respects live leases and takes over expired or missing active polls", { skip }, async t => {
  const f = await videoFixture(t, 15_000, 10_000);
  await f.start(f.worker);
  await until(async () => (await f.metrics()).delayed === 1);
  await f.worker.close();
  const v = await f.version();
  const url = `/api/viral-video/${v.suiteId}/versions/${v.id}/sync`;
  const refresh = () => f.app.fastify.inject({ method: "POST", url, headers: f.reader });
  const lock = async (key: string) => assert.ok(await f.repo.changePollKey(v.id, await f.repo.pollKey(v.id), "active:" + key));
  await lock((await f.repo.pollKey(v.id))!);
  assert.equal((await refresh()).statusCode, 409);
  await lock(`manual:${Date.now()}:${randomUUID()}:0`);
  await f.app.resumeInFlightViralVideoTasks();
  assert.equal((await f.metrics()).delayed, 2);
  assert.equal((await refresh()).statusCode, 409);
  assert.equal(f.received.queries.length, 0);
  await lock(`manual:${Date.now() - 181_000}:${randomUUID()}:0`);
  assert.equal((await refresh()).statusCode, 200);
  assert.ok((await f.repo.pollKey(v.id))?.startsWith("viral-poll:"));
  assert.equal((await f.metrics()).delayed, 3);
  await lock(`viral-poll:${v.id}:${randomUUID()}:0`);
  f.received.pending = false;
  const response = await refresh();
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().data.status, "completed");
  assert.deepEqual([f.received.submits, f.received.queries.length, f.received.downloads], [1, 2, 1]);
});

test("startup consumes a paid receipt after all submission retries fail without billing twice", { skip }, async t => {
  const f = await videoFixture(t, 15_000);
  const mark = t.mock.method(f.repo, "markSubmitted", async () => { throw new Error("database unavailable"); });
  await f.start(f.worker);
  await until(async () => (await f.producer.getQueueMetrics())["video-submit"].failed === 1);
  await f.worker.close();
  const v = await f.version();
  const key = `viral-videos/${v.suiteId}/${v.taskId}/v1.submission.json`;
  assert.ok(await f.storage.stat(key));
  assert.equal(v.status, "pending");
  assert.equal(mark.mock.callCount(), 12);
  mark.mock.restore();
  const get = f.storage.get.bind(f.storage);
  let reads = 0;
  t.mock.method(f.storage, "get", async (name: string) => {
    if (name === key && ++reads === 1) throw Object.assign(new Error("read failed"), { code: "OBJECT_READ_TIMEOUT" });
    return get(name);
  });
  const replacement = await BullMQQueueAdapter.connect(f.config);
  try {
    f.received.pending = false;
    await f.start(replacement);
    await until(async () => await f.status() === "completed");
    assert.equal((await f.version()).providerTaskId, "paid");
    assert.equal(await f.storage.stat(key), null);
    assert.deepEqual([reads, f.received.submits, f.received.queries.length, f.received.downloads], [2, 1, 1, 1]);
    assert.ok(f.received.owners.every(owner => owner === f.owner));
  } finally { await replacement.close(); }
});

test("a worker taking over an expired manual lease excludes refresh during the provider query", { skip }, async t => {
  const f = await videoFixture(t, 15_000, 10_000);
  await f.start(f.worker);
  await until(async () => (await f.metrics()).delayed === 1);
  const v = await f.version();
  const manual = `manual:${Date.now() - 181_000}:${randomUUID()}:0`;
  assert.ok(await f.repo.changePollKey(v.id, await f.repo.pollKey(v.id), "active:" + manual));
  const release = Promise.withResolvers<void>();
  let queries = 0;
  t.mock.method(f.videoProvider, "queryTask", async () => {
    if (++queries === 1) await release.promise;
    return { status: "completed" };
  });
  try {
    await f.producer.enqueue("video-poll", "viral-poll", {
      ...payload(manual), ownerUserId: f.owner, jobId: v.taskId, suiteId: v.suiteId, versionId: v.id,
    });
    await until(async () => queries === 1);
    const url = `/api/viral-video/${v.suiteId}/versions/${v.id}/sync`;
    const response = await f.app.fastify.inject({ method: "POST", url, headers: f.reader });
    assert.equal(response.statusCode, 409);
  } finally { release.resolve(); }
  await until(async () => await f.status() === "completed");
  assert.deepEqual([queries, f.received.downloads], [1, 1]);
});

test("task-visual-audit runs on a separate llm-plan Worker with only owner and version identifiers", { skip }, async t => {
  const { producer, worker, job } = await fixture(t);
  const { service, reader } = await createRoleSessions();
  const actor = await resolveRequestActor(service, reader);
  assert.ok(actor.kind === "user");
  const repository = new MemorySuiteRepository(), storage = new MemoryStorage(), tasks = new MemoryTaskRepository();
  const suite = await runWithRequestActor(actor, () => repository.createSuite("核对商品"));
  const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: "brown" } }).png().toBuffer();
  let renders = 0, checks = 0, entered = false;
  const finish = Promise.withResolvers<void>();
  const deps: StudioDependencies = {
    repository, storage, authService: service, taskRepository: tasks,
    provider: { async edit() { renders++; return { bytes, mimeType: "image/png" }; } },
    llmClient: {
      provider: "test", model: "offline", isFake: true,
      async generatePlan() { throw Error("unexpected planning"); },
      async inspectGeneratedImage(input) {
        entered = true;
        await finish.promise;
        assert.equal(workspaceOwnerId(), actor.userId);
        assert.equal(input.referenceImages.length, 1);
        checks++;
        return { issues: [{ severity: "severe", kind: "wrong_port", description: "左侧端口错位" }], repairDirective: "移回背面" };
      },
    },
  };
  const api = createSuiteStudioApp({ ...deps, queue: producer });
  t.after(() => api.dispose());
  const upload = await api.upload(suite.id, { bytes, mimeType: "image/png", filename: "source.png" }, reader);
  assert.equal(upload.status, 201);
  const { task } = await tasks.createCustomTask({
    suiteId: suite.id, title: "card", purpose: "test", promptDraft: "paint", imageType: "main",
    planSnapshotId: null, sourceInputImageId: upload.body.data.id, generationParams: {},
  });
  createStudioServices({ ...deps, queue: worker }, "worker");
  worker.assertRegistered("llm-plan", "task-visual-audit");
  await worker.startWorkers();
  const url = "/api/tasks/" + task.id;
  const generation = await api.request("POST", url + "/generate", {
    headers: { ...reader, "idempotency-key": randomUUID() }, body: {},
  });
  assert.equal(generation.status, 202);
  await until(async () => (await tasks.getBatch(generation.body.data.batchId))?.status === "completed");
  const history = async () => (await tasks.listTaskVersions(task.id)).versions[0];
  const version = await history();
  assert.equal(checks, 0);
  const response = await api.request("POST", url + "/visual-audit", { headers: reader, body: { versionId: version.id } });
  assert.equal(response.status, 202);
  let auditId: string;
  try {
    await until(async () => entered);
    auditId = (await history()).contextSnapshot.visualAuditPending.id;
  } finally { finish.resolve(); }
  await until(async () => !!(await history()).contextSnapshot.visualQc);
  const audited = await history();
  assert.equal(audited.id, version.id);
  assert.equal(audited.contextSnapshot.visualQc.status, "warning");
  assert.equal(audited.contextSnapshot.visualAuditPending, undefined);
  assert.equal(checks, 1);
  assert.equal(renders, 1);
  const ids = await producer.getQueueMetrics();
  assert.equal(ids["image-gen"].completed, 1);
  const queueJob = await job("llm-plan", "task-visual-audit:" + task.id + ":" + version.id + ":" + auditId);
  assert.equal(queueJob.name, "task-visual-audit");
  const data = JSON.parse(queueJob.data);
  assert.equal(data.ownerUserId, actor.userId);
  assert.equal(data.versionId, version.id);
  assert.equal(data.jobId, task.id);
  assert.doesNotMatch(queueJob.data, /source.png|base64|端口|Buffer/);
});
