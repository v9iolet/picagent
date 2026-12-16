import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import * as z from "zod";
import { PRODUCT_CARD_ALL_FIELDS, productCardFieldFailure } from "@picagent/shared/product-card";
import { validationError } from "@picagent/shared/validation";
import { errorMessages } from "@picagent/core/api-errors";
import { AuthError } from "@picagent/core/errors/auth";
import { SettingsError } from "@picagent/core/model-settings";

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
  if (error instanceof SettingsError) return send(error.status, error.code, error.message);
  if (error.statusCode === 413 || error.code === "FST_ERR_CTP_BODY_TOO_LARGE" || error.code === "FST_REQ_FILE_TOO_LARGE") {
    return send(413, "PAYLOAD_TOO_LARGE");
  }
  if (error instanceof z.ZodError || hasZodFastifySchemaValidationErrors(error)) {
    const issues = error instanceof z.ZodError ? error.issues : error.validation.map(issue => ({
      path: issue.instancePath.split("/").slice(1), message: issue.message ?? "",
    }));
    const route = request.routeOptions.url ?? request.url;
    const isAuth = request.requestTarget?.isAuth ?? /^\/api\/(?:auth|admin)(?:\/|$)/i.test(route);
    const card = route.startsWith("/api/product-cards");
    const session = route.startsWith("/api/product-onboarding/sessions");
    if ((card || session) && error.validationContext === "params") {
      if (issues.some(i => i.path[0] === "variant")) return notFound(request, reply);
      const preview = route.includes("/preview/");
      return send(404, card
        ? preview ? "PRODUCT_CARD_IMAGE_NOT_FOUND" : "PRODUCT_CARD_NOT_FOUND"
        : preview ? "PRODUCT_ONBOARDING_IMAGE_NOT_FOUND" : "PRODUCT_ONBOARDING_SESSION_NOT_FOUND");
    }
    if ((card || session && route.endsWith("/draft")) && error.validationContext === "body") {
      const fields = issues.map(issue => ({
        ...issue, path: issue.path[0] === "draftCard" ? issue.path.slice(1) : issue.path,
      })).filter(issue => PRODUCT_CARD_ALL_FIELDS.some(key => key === issue.path[0]));
      if (fields.length) {
        const { code, message, missingFields, fieldErrors } = productCardFieldFailure(fields);
        return reply.code(400).send({
          error: { code, message, missingFields, details: { missingFields, fieldErrors } }, requestId: request.id,
        });
      }
    }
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
