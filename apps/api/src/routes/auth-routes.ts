import type { FastifyRequest } from "fastify";
import { hasZodFastifySchemaValidationErrors, type FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import * as z from "zod";
import { authUserSchema, bindEmailSchema, changePasswordSchema, loginSchema, registerSchema, resetPasswordSchema, sendCodeSchema } from "@picagent/shared/auth-schemas";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import type { AuthService } from "@picagent/core/auth/auth-service";
import { AuthError } from "@picagent/core/errors/auth";
import { notFound } from "../http/http-errors.js";

export function sessionHeaders(request: FastifyRequest, service: AuthService) {
  const name = service.cookieName;
  return { cookie: name + "=" + (request.cookies[name] ?? "") };
}

export const envelope = <T extends z.ZodType>(data: T) => z.object({ data, requestId: z.string() });
const signIn = envelope(z.object({ authenticated: z.boolean(), user: authUserSchema, expiresAt: z.string() }));
const session = envelope(z.object({
  authEnabled: z.boolean(), authenticated: z.boolean(), user: authUserSchema.nullable(), expiresAt: z.string().optional(),
}));
const captcha = envelope(z.object({
  captchaId: z.string(), imageDataUrl: z.string(), ttlSeconds: z.number(), expiresAt: z.string(),
}));

// AuthService checks account conflicts before OTP and counts malformed guesses under a row lock.
// Defer only OTP failures to that transaction. All other schema errors stop the request.
const transactionalOtp = {
  attachValidation: true,
  async preHandler(request: FastifyRequest) {
    const error = request.validationError;
    if (error && !(hasZodFastifySchemaValidationErrors(error) &&
      error.validation.every((issue: { instancePath: string }) => issue.instancePath === "/emailCode"))) throw error;
  },
};

// A coarse per-IP ceiling also covers invalid challenges, independently of the domain clock.
const config = { rateLimit: { max: 60, timeWindow: "1 minute" } };

export const registerAuthRoutes: FastifyPluginAsyncZod<{ deps: StudioDependencies }> = async (app, { deps }) => {
  const service = deps.authService;
  function meta(req: FastifyRequest) {
    return { ipAddress: req.ip, userAgent: req.headers["user-agent"], isSecureRequest: req.protocol === "https" };
  }
  app.get("/api/health", {
    schema: { response: { 200: envelope(z.object({ ready: z.boolean(), publicMediaStorageEnabled: z.boolean() })) } },
  }, async req => ({
    data: { ready: true, publicMediaStorageEnabled: deps.storage.hasPublicMediaUrl() }, requestId: req.id,
  }));
  app.get("/api/auth/session", { schema: { response: { 200: session } } }, async req => {
    if (!service) return { data: { authEnabled: false, authenticated: true, user: null }, requestId: req.id };
    const snapshot = await service.authenticateHeaders(sessionHeaders(req, service));
    const data = {
      authEnabled: true, authenticated: snapshot.authenticated, user: snapshot.user,
      ...(snapshot.authenticated ? { expiresAt: snapshot.expiresAt } : {}),
    };
    return { data, requestId: req.id };
  });
  app.post("/api/auth/logout", {
    schema: { response: { 200: envelope(z.object({ ok: z.boolean() })) } },
  }, async (req, reply) => {
    if (service) {
      const { isSecureRequest } = meta(req);
      await service.logout(sessionHeaders(req, service), isSecureRequest);
      reply.setCookie(service.cookieName, "", service.sessionCookieOptions(isSecureRequest, true));
    }
    return { data: { ok: true }, requestId: req.id };
  });

  // Keep all schemas visible to offline documentation even when authentication is disabled.
  app.addHook("onRequest", async (req, reply) => {
    if (!service && !["/api/health", "/api/auth/session", "/api/auth/logout"].includes(req.routeOptions.url ?? "")) {
      return notFound(req, reply);
    }
  });
  app.get("/api/auth/captcha", { config, schema: { response: { 200: captcha } } }, async req => ({
    data: await service!.createCaptcha(), requestId: req.id,
  }));
  app.post("/api/auth/login", { config, schema: { body: loginSchema, response: { 200: signIn } } }, async (req, reply) => {
    const connection = meta(req);
    const result = await service!.login({ ...req.body, ...connection });
    if (!result.ok) throw new AuthError(result.code, result.status);
    reply.setCookie(service!.cookieName, result.token, service!.sessionCookieOptions(connection.isSecureRequest));
    return { data: { authenticated: true, user: result.user, expiresAt: result.expiresAt }, requestId: req.id };
  });
  app.post("/api/auth/register", {
    ...transactionalOtp, config, schema: { body: registerSchema, response: { 201: signIn } },
  }, async (req, reply) => {
    const connection = meta(req);
    const result = await service!.register(req.body, connection);
    reply.setCookie(service!.cookieName, result.token, service!.sessionCookieOptions(connection.isSecureRequest));
    return reply.code(201).send({ data: { authenticated: true, user: result.user, expiresAt: result.expiresAt }, requestId: req.id });
  });
  app.post("/api/auth/email/send-code", {
    config, schema: { body: sendCodeSchema, response: { 200: envelope(z.object({ sent: z.boolean(), cooldownSeconds: z.number() })) } },
  }, async req => ({
    data: await service!.sendCode(req.body, sessionHeaders(req, service!), req.ip), requestId: req.id,
  }));
  app.post("/api/auth/password/reset", {
    ...transactionalOtp, config, schema: { body: resetPasswordSchema, response: { 200: envelope(z.object({ reset: z.boolean() })) } },
  }, async req => ({ data: await service!.resetPassword(req.body), requestId: req.id }));
  app.post("/api/auth/password/change", {
    ...transactionalOtp, config, schema: { body: changePasswordSchema, response: { 200: envelope(z.object({ changed: z.boolean() })) } },
  }, async req => ({ data: await service!.changePassword(req.body, sessionHeaders(req, service!)), requestId: req.id }));
  app.post("/api/auth/email/bind", {
    ...transactionalOtp, config, schema: { body: bindEmailSchema, response: { 200: envelope(z.object({ user: authUserSchema })) } },
  }, async req => ({ data: await service!.bindEmail(req.body, sessionHeaders(req, service!)), requestId: req.id }));
};
