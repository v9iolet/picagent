import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import * as z from "zod";
import { requireAdminActor } from "@picagent/core/auth/request-actor";
import { AuthError } from "@picagent/core/errors/auth";
import { queueNames, type QueueRuntime } from "@picagent/core/queue/runtime";
import { envelope } from "./auth-routes.js";

const count = z.int().nonnegative();
const metrics = z.record(z.enum(queueNames), z.object({
  waiting: count, active: count, delayed: count, failed: count, completed: count,
}));

export const registerAdminQueueRoutes: FastifyPluginAsyncZod<{ queue: QueueRuntime }> = async (app, { queue }) => {
  app.get("/api/admin/queues/metrics", {
    schema: { response: { 200: envelope(metrics) } },
  }, async request => {
    if (requireAdminActor().kind !== "user") throw new AuthError("UNAUTHORIZED", 401);
    return { data: await queue.getQueueMetrics(), requestId: request.id };
  });
};
