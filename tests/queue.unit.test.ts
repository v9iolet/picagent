import assert from "node:assert/strict";
import test from "node:test";
import { enforceWorkspaceContext, getCurrentActor, workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { currentRequestId } from "@picagent/core/observability";
import { loadQueueConfig } from "@picagent/core/config";
import { AuthError } from "@picagent/core/errors/auth";
import { InlineTestQueueAdapter } from "@picagent/core/queue/inline";
import { createStudioJobs } from "@picagent/core/queue/studio-jobs";
import { MemoryPipelineRepository } from "@picagent/core/repositories/memory-pipeline-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { isTransientError, QueueExecutor } from "@picagent/core/queue/runtime";
import { payload } from "./queue-fixture.js";

test("queue configuration defaults and Redis selection", () => {
  const original = process.env;
  try {
    process.env = {};
    assert.equal(loadQueueConfig().mode, "inline");
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    assert.equal(loadQueueConfig().mode, "bullmq");
    assert.deepEqual(loadQueueConfig().concurrency, { "llm-plan": 4, "image-gen": 3, "video-submit": 2, "video-poll": 4 });
    process.env.QUEUE_MODE = "inline";
    assert.equal(loadQueueConfig().mode, "inline");
    process.env.QUEUE_IMAGE_GEN_RATE_MAX = "3";
    assert.throws(loadQueueConfig, /RATE_DURATION/);
    process.env.QUEUE_IMAGE_GEN_RATE_DURATION_MS = "800";
    assert.deepEqual(loadQueueConfig().imageLimiter, { max: 3, duration: 800 });
    process.env.QUEUE_LLM_PLAN_CONCURRENCY = "0";
    assert.throws(loadQueueConfig, /CONCURRENCY/);
    process.env = { NODE_ENV: "production" };
    assert.throws(loadQueueConfig, /REDIS_URL/);
  } finally { process.env = original; }
});

test("inline queue deduplicates, restores owner, delays and joins after terminal child states", async () => {
  const queue = new InlineTestQueueAdapter({ enforceWorkspaceContext: true, backoffMs: 5 });
  const calls: string[] = [];
  queue.register("image-gen", "child", async (data, attempt) => {
    calls.push(data.idempotencyKey + attempt.number);
    assert.equal(workspaceOwnerId(), "owner-1");
    if (data.idempotencyKey === "bad") throw new AuthError("FORBIDDEN", 403);
    if (!attempt.last) throw new Error("LLM_HTTP_429");
  });
  queue.register("llm-plan", "parent", async () => { calls.push("joined"); });
  queue.register("video-poll", "poll", async () => { calls.push("poll"); });
  await queue.enqueueFlow({ queue: "llm-plan", name: "parent", data: payload("join") },
    ["bad", "ok"].map(key => ({ queue: "image-gen", name: "child", data: payload(key) })));
  await queue.enqueue("image-gen", "child", payload("ok"));
  await queue.enqueueDelayed("video-poll", "poll", payload("late"), 35);
  await queue.enqueue("video-poll", "poll", { ...payload("no-owner"), ownerUserId: null });
  assert.equal((await queue.getQueueMetrics())["video-poll"].delayed, 1);
  await queue.close();
  assert.deepEqual(calls.filter(x => x !== "poll"), ["bad1", "ok1", "ok2", "ok3", "joined"]);
  assert.equal(calls.filter(x => x === "poll").length, 1);
  assert.equal((await queue.getQueueMetrics())["image-gen"].failed, 1);
  assert.equal((await queue.getQueueMetrics())["video-poll"].failed, 1);
  assert.equal(getCurrentActor().kind, "guest");
});

test("inline jobs use the same bounded completed history as BullMQ", async () => {
  const queue = new InlineTestQueueAdapter();
  queue.register("llm-plan", "history", async () => {});
  for (let index = 0; index < 501; index++) {
    await queue.enqueue("llm-plan", "history", payload(String(index)));
  }
  await queue.close();
  assert.equal((await queue.getQueueMetrics())["llm-plan"].completed, 500);
});

test("worker rejects missing ownership even when explicitly configured false under global authentication", async () => {
  const executor = new QueueExecutor({ enforceWorkspaceContext: false });
  enforceWorkspaceContext();
  try {
    for (const ownerUserId of [undefined, null, " "]) {
      await assert.rejects(executor.execute({
        queue: "llm-plan", name: "job", data: { ...payload("key"), ownerUserId: ownerUserId! },
      }, 1), { name: "UnrecoverableError", message: /ownerUserId/ });
    }
  } finally { enforceWorkspaceContext(false); }
});

test("reject binary, encoded media and unexpected job metadata before scheduling", async () => {
  const queue = new InlineTestQueueAdapter();
  for (const extra of [
    { bytes: Buffer.from("raw") }, { jobId: Buffer.from("raw") }, { nested: { image: "base64" } },
    { versionId: "data:image/png;base64,AAAA" }, { jobId: Buffer.alloc(1024).toString("base64") },
    { traceContext: { baggage: "untrusted" } },
  ]) {
    // @ts-expect-error Binary content is invalid both at compile time and for untyped producers.
    await assert.rejects(queue.enqueue("image-gen", "render", Object.assign(payload("key"), extra)), { name: "UnrecoverableError" });
  }
});

test("流水线提交遇 ECONNRESET 并写回中断后，不再触发队列自动重试", async t => {
  const queue = new InlineTestQueueAdapter();
  t.after(() => queue.close());
  const suites = new MemorySuiteRepository();
  const runs = new MemoryPipelineRepository();
  const suite = await suites.createSuite("中断测试");
  const now = new Date().toISOString();
  const { run } = await runs.createRun({
    id: "run", suiteId: suite.id, idempotencyKey: "key", status: "running", currentPhase: "category_prompting",
    config: {}, errorCode: null, errorMessage: null, createdAt: now, updatedAt: now, completedAt: null,
  });
  const submit = createStudioJobs(queue, suites, runs).pipeline("suite-categories", async () => {});
  t.mock.method(queue, "enqueue", async () => {
    throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
  });
  await assert.rejects(submit(run), error => {
    assert.equal(isTransientError(error), false);
    return error instanceof Error && error.message === "PIPELINE_INTERRUPTED";
  });
  const failed = await runs.getRun(run.id);
  assert.equal(failed?.status, "failed");
  assert.equal(failed?.errorCode, "PIPELINE_INTERRUPTED");
});

test("only transient provider or network failures retry", () => {
  for (const e of [new Error("LLM_TIMEOUT"), new Error("LLM_HTTP_503"), { status: 429 }, { cause: { code: "ECONNRESET" } }])
    assert.equal(isTransientError(e), true);
  for (const e of [new Error("LLM_HTTP_400"), new Error("LISTING_INVALID_CONTENT"),
    Object.assign(new Error("LLM_NOT_CONFIGURED"), { status: 503 }), new AuthError("UNAUTHORIZED", 401)])
    assert.equal(isTransientError(e), false);
});

test("inline queue accepts absent optional IDs, clamps negative delay and propagates request context", async () => {
  const queue = new InlineTestQueueAdapter();
  const calls: Array<string | undefined> = [];
  queue.register("llm-plan", "optional", async data => {
    calls.push(currentRequestId(), data.jobId);
    assert.match(data.traceContext!.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-/);
  });
  await queue.enqueueDelayed("llm-plan", "optional", { ...payload("optional"), jobId: undefined }, -1);
  assert.equal((await queue.getQueueMetrics())["llm-plan"].delayed, 0);
  await queue.close();
  assert.deepEqual(calls, ["request-1", undefined]);
  assert.equal(currentRequestId(), undefined);
});
