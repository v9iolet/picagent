import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type * as z from "zod";
import { getCurrentActor } from "@picagent/core/auth/request-actor";
import type { AppResponse } from "@picagent/core/api-response";
import { errorMessages, fail } from "@picagent/core/api-errors";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { idempotencyHeadersSchema, suiteParamsSchema, taskParamsSchema } from "@picagent/shared/creation-schemas";

export interface CreationContext {
  params: Record<string, string>;
  headers: Record<string, string | undefined>;
  idempotencyKey?: string;
  query: URLSearchParams;
  body: unknown;
  pathname: string;
  request: FastifyRequest;
}

export function sendResult(reply: FastifyReply, result: AppResponse) {
  reply.code(result.status).headers(result.headers ?? {});
  if (result.stream) return reply.send(result.stream);
  if (result.raw) {
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "private, max-age=60");
    return reply.send(result.raw);
  }
  return reply.send(result.body);
}

export function respond(handler: (context: CreationContext) => AppResponse | Promise<AppResponse>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    const headers = request.headers as CreationContext["headers"];
    return sendResult(reply, await handler({
      params: request.params as CreationContext["params"], headers, body: request.body,
      idempotencyKey: headers["idempotency-key"]?.trim(), query: searchParams, pathname, request,
    }));
  };
}

export function respondKeyed(handler: (context: CreationContext & { idempotencyKey: string }) => Promise<AppResponse>) {
  return respond(context => context.idempotencyKey
    ? handler({ ...context, idempotencyKey: context.idempotencyKey })
    : fail("MISSING_IDEMPOTENCY_KEY"));
}

// Run after the workspace guard so a malformed body cannot disclose another user's resource.
type InputError = string | Record<string, string>;
export function input(body?: z.ZodType, errors: InputError = "INVALID_REQUEST_BODY", keyed = false) {
  return {
    schema: { ...(body && { body }), ...(keyed && { headers: idempotencyHeadersSchema }) },
    attachValidation: true,
    async preHandler(request: FastifyRequest, reply: FastifyReply) {
      if (keyed && !idempotencyHeadersSchema.safeParse(request.headers).success) {
        return sendResult(reply, fail("MISSING_IDEMPOTENCY_KEY"));
      }
      if (!request.validationError) return;
      const issue = request.validationError.validation?.[0];
      const field = issue?.instancePath.split("/")[1] ?? "";
      const code = issue?.message && Object.hasOwn(errorMessages, issue.message) ? issue.message
        : typeof errors === "string" ? errors : errors[field] ?? errors._ ?? "INVALID_REQUEST_BODY";
      return sendResult(reply, fail(code, code === "STRUCTURE_PLAN_INVALID" ? 409 : 400));
    },
  };
}

export function keyed(body?: z.ZodType, errors?: InputError) {
  return input(body, errors, true);
}

export function installWorkspaceGuard(app: FastifyInstance, deps: StudioDependencies) {
  app.addHook("preHandler", async (request, reply) => {
    const params = request.params as Record<string, string>;
    if (getCurrentActor().kind !== "user") return;
    if (params.suiteId && (!suiteParamsSchema.safeParse(params).success || !await deps.repository.getSuite(params.suiteId))) {
      return sendResult(reply, fail("INVALID_SUITE_ID", 404));
    }
    if (request.routeOptions.url?.startsWith("/api/suite-tasks/") || request.routeOptions.url?.startsWith("/api/tasks/:taskId/")) {
      if (!taskParamsSchema.safeParse(params).success) return sendResult(reply, fail("INVALID_SUITE_TASK", 404));
      const task = await deps.taskRepository?.getTask(params.taskId);
      if (!task || !await deps.repository.getSuite(task.suiteId)) return sendResult(reply, fail("INVALID_SUITE_TASK", 404));
    }
  });
}
