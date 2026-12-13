import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { trace } from "@opentelemetry/api";
import { initializeObservability, shutdownObservability } from "@picagent/core/observability";
import { Redis } from "ioredis";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { loadQueueConfig } from "@picagent/core/config";
import { MemoryListingRepository } from "@picagent/core/listing-copy";
import { listingGenerationKey, listingOperations } from "@picagent/core/listing-copy-generation";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { BullMQQueueAdapter } from "@picagent/core/queue/bullmq";
import { queueJobId, type QueueName } from "@picagent/core/queue/runtime";
import { MemoryPlatformRepository } from "@picagent/core/repositories/memory-platform-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { checkMetrics, payload, until } from "./queue-fixture.js";
import { createRoleSessions } from "./role-sessions-fixture.js";

const skip = process.env.REDIS_CONTRACT_TEST !== "1";
async function fixture(t: TestContext) {
  const config = {
    ...loadQueueConfig(), prefix: "contract-" + randomUUID(), backoffMs: 75,
    enforceWorkspaceContext: true, imageLimiter: { max: 1, duration: 100 },
  };
  assert.ok(config.redisUrl);
  const redis = new Redis(config.redisUrl);
  const producer = await BullMQQueueAdapter.connect(config);
  const worker = await BullMQQueueAdapter.connect(config);
  t.after(async () => {
    await worker.close();
    await producer.close();
    try {
      let cursor = "0";
      do {
        const [next, keys] = await redis.scan(cursor, "MATCH", config.prefix + ":*", "COUNT", 200);
        if (keys.length) await redis.del(...keys);
        cursor = next;
      } while (cursor !== "0");
    } finally { redis.disconnect(); }
  });
  const jobKey = (queue: QueueName, key: string) => config.prefix + ":" + queue + ":" + queueJobId(key);
  const job = (queue: QueueName, key: string) => redis.hgetall(jobKey(queue, key));
  return { producer, worker, job, redis, jobKey };
}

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
