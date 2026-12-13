import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import * as z from "zod";
import { validationError } from "@picagent/shared/validation";
import { errorMessages } from "@picagent/core/api-errors";
import { AuthError } from "@picagent/core/errors/auth";

export function notFound(request: FastifyRequest, reply: FastifyReply) {
  return reply.code(404).send({ error: { code: "NOT_FOUND", message: "请求不存在" }, requestId: request.id });
}

export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  const send = (status: number, code: string, message = errorMessages[code], details?: Record<string, unknown>) =>
    reply.code(status).send({ error: { code, message, details }, requestId: request.id });

  if (error instanceof AuthError) {
    reply.header("cache-control", "no-store");
    return send(error.status, error.code, error.message, error.details);
  }
  if (error.statusCode === 413 || error.code === "FST_ERR_CTP_BODY_TOO_LARGE" || error.code === "FST_REQ_FILE_TOO_LARGE") {
    return send(413, "PAYLOAD_TOO_LARGE");
  }
  if (error instanceof z.ZodError || hasZodFastifySchemaValidationErrors(error)) {
    const issues = error instanceof z.ZodError ? error.issues : error.validation.map(issue => ({
      path: issue.instancePath.split("/").slice(1), message: issue.message ?? "",
    }));
    const isAuth = /^\/api\/(auth|admin)\//.test(request.url);
    const fallback = isAuth && error.validationContext === "params" ? "USER_NOT_FOUND"
      : isAuth ? "INVALID_AUTH_INPUT" : "INVALID_REQUEST_BODY";
    const { code, message, details } = validationError(issues, fallback);
    const status = code === "USER_NOT_FOUND" ? 404 : code === "INVALID_CURRENT_PASSWORD" ? 401 : 400;
    return send(status, code, message, details);
  }
  if (error.validation || error.statusCode === 400) return send(400, "INVALID_REQUEST_BODY", "请求体格式不正确");
  if (error.statusCode === 415) return send(415, "UNSUPPORTED_MEDIA_TYPE", "不支持的请求格式");
  if (error.statusCode === 429) return send(429, "TOO_MANY_REQUESTS", "请求过于频繁，请稍后再试");
  request.log.error(error);
  return send(500, "INTERNAL_ERROR", "服务暂时不可用，请重试");
}
