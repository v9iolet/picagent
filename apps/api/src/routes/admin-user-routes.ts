import type { FastifyReply } from "fastify";
import { asRecord } from "@picagent/core/api-response";
import * as z from "zod";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  adminCreateUserSchema, adminDeleteUserSchema, adminResetPasswordSchema, adminStatusSchema,
  adminUserListSchema, adminUserParamsSchema, adminUserQuerySchema, adminUserSummarySchema,
} from "@picagent/shared/auth-schemas";
import type { AdminUsersService } from "@picagent/core/auth/admin-users";
import type { ReadMemoryUsage } from "@picagent/core/auth/types";
import { AuthError } from "@picagent/core/errors/auth";
import { envelope } from "./auth-routes.js";

export const registerAdminUserRoutes: FastifyPluginAsyncZod<{
  service?: AdminUsersService; usage: ReadMemoryUsage;
}> = async (app, { service, usage }) => {
  const base = "/api/admin/users";
  const user = base + "/:userId";
  const params = adminUserParamsSchema;
  const response = { 200: envelope(adminUserSummarySchema) };
  app.addHook("onRequest", async () => {
    if (!service) throw new AuthError("UNAUTHORIZED", 401);
  });
  app.get(base, {
    schema: { querystring: adminUserQuerySchema, response: { 200: envelope(adminUserListSchema) } },
  }, async req => ({ data: await service!.list(req.query, usage), requestId: req.id }));
  app.post(base, {
    schema: { body: adminCreateUserSchema, response: { 201: envelope(adminUserSummarySchema) } },
  }, async (req, reply) => reply.code(201).send({ data: await service!.create(req.body, usage), requestId: req.id }));

  for (const [method, action, suffix, body, result] of [
    ["DELETE", "delete", "", adminDeleteUserSchema, response],
    ["PATCH", "status", "/status", adminStatusSchema, response],
    ["POST", "reset-password", "/reset-password", adminResetPasswordSchema,
      { 200: envelope(z.object({ user: adminUserSummarySchema, temporaryPassword: z.string().optional() })) }],
    ["POST", "revoke-sessions", "/revoke-sessions", undefined, { 200: envelope(z.object({ revokedCount: z.number() })) }],
  ] as const) {
    app.route({
      method, url: user + suffix,
      schema: { params, ...(body && { body }), response: result },
      async handler(req, reply) {
        const output: FastifyReply = reply;
        const data = await service!.mutate(action, req.params.userId, asRecord(req.body), usage);
        return output.send({ data, requestId: req.id });
      },
    });
  }
};
