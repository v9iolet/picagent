import { fail } from "@picagent/core/api-errors";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppResponse } from "@picagent/core/api-response";

export function sendResource(reply: FastifyReply, result: AppResponse) {
  reply.code(result.status).headers(result.headers ?? {});
  if (result.raw) return reply.send(result.raw);
  return reply.send({ ...result.body, requestId: reply.request.id });
}

// A malformed edit must not reveal a foreign resource or bypass the completed-session guard.
// Successful edits already check ownership inside the service, so only errors need a lookup here.
export function checkInvalidEdit(get: (id: string) => Promise<AppResponse>, session = false) {
  return {
    attachValidation: true,
    async preHandler(request: FastifyRequest, reply: FastifyReply) {
      const error = request.validationError;
      if (!error) return;
      if (error.validationContext === "body") {
        const existing = await get((request.params as { id: string }).id);
        if (existing.status !== 200) return sendResource(reply, existing);
        if (session && "data" in existing.body && (existing.body.data as { status: string }).status === "completed") {
          return sendResource(reply, fail("PRODUCT_ONBOARDING_SESSION_COMPLETED", 409));
        }
      }
      throw error;
    },
  };
}
