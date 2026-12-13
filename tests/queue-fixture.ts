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
