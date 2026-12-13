import test from "node:test";
import { InlineTestQueueAdapter } from "@picagent/core/queue/inline";
import { checkMetrics, payload, until } from "./queue-fixture.js";

test("Fastify queue metrics are admin-only, non-cacheable, live and documented", async () => {
  const queue = new InlineTestQueueAdapter();
  queue.register("video-poll", "poll", async () => {});
  await queue.enqueue("video-poll", "poll", payload("poll"));
  await until(async () => (await queue.getQueueMetrics())["video-poll"].completed === 1);
  await checkMetrics(queue);
});
