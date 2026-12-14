import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { Redis } from "ioredis";
import { loadQueueConfig } from "@picagent/core/config";
import { BullMQQueueAdapter } from "@picagent/core/queue/bullmq";
import { queueJobId, type QueueName } from "@picagent/core/queue/runtime";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createFastifyApp } from "@picagent/api/app";
import { queueNames, type QueueRuntime } from "@picagent/core/queue/runtime";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { createRoleSessions } from "./role-sessions-fixture.js";

export function payload(idempotencyKey: string) {
  return { idempotencyKey, requestId: "request-1", ownerUserId: "owner-1" };
}

export async function until(predicate: () => Promise<boolean>) {
  const end = Date.now() + 8000;
  while (!await predicate()) {
    assert.ok(Date.now() < end, "Timed out waiting for queue state");
    await delay(10);
  }
}

export async function checkMetrics(queue: QueueRuntime) {
  const { service, reader, admin } = await createRoleSessions();
  const app = createFastifyApp({
    authService: service, queue, repository: new MemorySuiteRepository(), storage: new MemoryStorage(),
  });
  const url = "/api/admin/queues/metrics";
  try {
    for (const [headers, status] of [[{}, 401], [reader, 403], [admin, 200]] as const) {
      const response = await app.inject({ url, headers });
      assert.equal(response.statusCode, status);
      assert.equal(response.headers["cache-control"], "no-store");
      if (status === 200) {
        assert.deepEqual(response.json().data, await queue.getQueueMetrics());
        assert.deepEqual(Object.keys(response.json().data).sort(), [...queueNames].sort());
        assert.equal(response.json().data["video-poll"].completed, 1);
      }
    }
    const spec = await app.inject({ url: "/api/openapi.json", headers: admin });
    assert.ok(spec.json().paths[url].get.responses[200]);
  } finally {
    await app.close();
    await app.dispose();
  }
}

export async function redisFixture(t: TestContext, auth = true, parallel = false) {
  const config = {
    ...loadQueueConfig(), prefix: "contract-" + randomUUID(), backoffMs: 75,
    enforceWorkspaceContext: auth, imageLimiter: parallel ? undefined : { max: 1, duration: 100 },
    concurrency: { ...loadQueueConfig().concurrency, "image-gen": 2 },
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
  return { producer, worker, job, redis, jobKey, config };
}
