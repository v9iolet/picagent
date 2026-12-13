import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { workspacePath } from "@picagent/core/workspace-path";
import { resolveRequestActor, runWithRequestActor, type RequestActor } from "@picagent/core/auth/request-actor";
import { isLoopbackProxy, trustProxyFromEnv, type RequestHeaders } from "@picagent/core/auth/request-meta";
import type { ReadMemoryUsage } from "@picagent/core/auth/types";
import type { AppResponse } from "@picagent/core/api-response";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { AuthError } from "@picagent/core/errors/auth";
import { DEFAULT_REQUEST_BODY_MAX_BYTES, largeBodyRoutes } from "../request-body-limit.js";
import { registerAuthRoutes, sessionHeaders } from "../routes/auth-routes.js";
import type { QueueRuntime } from "@picagent/core/queue/runtime";
import { runWithRequestTrace } from "@picagent/core/observability";
import { registerAdminQueueRoutes } from "../routes/admin-queue-routes.js";
import { registerAdminUserRoutes } from "../routes/admin-user-routes.js";
import { createStaticAssetHandler } from "./static-assets.js";
import { requireRouteAccess } from "./request-access.js";
import { isApiPathname } from "./router.js";
import { errorHandler, notFound } from "./http-errors.js";

interface BusinessApp {
  queue: QueueRuntime;
  helpers: { dispose(): Promise<void>; resumeInFlightViralVideoTasks(): Promise<void> };
  usage: ReadMemoryUsage;
  dispatchHttp(method: string, url: URL, headers: RequestHeaders, body: Buffer): Promise<AppResponse>;
}

function installAccess(app: FastifyInstance, { authService }: StudioDependencies) {
  app.addHook("onRequest", (request, reply, done) => {
    // Fastify uses the last forwarded protocol by default. The existing proxy
    // contract uses the first, and never downgrades a real TLS connection.
    const forwarded = request.headers["x-forwarded-proto"];
    if (typeof forwarded === "string") {
      request.headers["x-forwarded-proto"] = "encrypted" in request.socket && request.socket.encrypted
        ? "https" : forwarded.split(",")[0].trim().toLowerCase();
    }
    const { pathname, search } = new URL(request.url, "http://localhost");
    // Fastify decodes static segments when matching routes. Check both the actual
    // target and the matched template so an encoded prefix cannot bypass a guard.
    const route = request.routeOptions.url ?? "";
    if (!isApiPathname(pathname) && !isApiPathname(route)) return done();
    const privateResponse = /^\/api\/(?:auth|admin)(?:\/|$)/i;
    if (privateResponse.test(pathname) || privateResponse.test(route)) reply.header("cache-control", "no-store");

    function authorize(actor: RequestActor) {
      runWithRequestActor(actor, () => {
        try {
          requireRouteAccess(request.method, pathname + search);
          if (route && route !== pathname && !route.endsWith("*")) requireRouteAccess(request.method, route + search);
          if (route === "/api/openapi.json" && actor.kind === "offline_test" && process.env.NODE_ENV === "production") {
            throw new AuthError("UNAUTHORIZED", 401);
          }
        } catch (error) {
          return done(error as Error);
        }
        done();
      });
    }
    if (!authService) return authorize({ kind: "offline_test" });
    // The session handler returns the full snapshot itself, without a second DB read.
    if (request.method === "GET" && pathname === "/api/auth/session") return authorize({ kind: "guest" });
    resolveRequestActor(authService, sessionHeaders(request, authService)).then(authorize, done);
  });
}

function installBridge(app: FastifyInstance, business: BusinessApp) {
  // Only this child scope needs the original bytes for the legacy JSON/multipart parsers.
  // Fastify's buffer reader enforces the same total limit for fixed and chunked bodies.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  async function handle(request: FastifyRequest, reply: FastifyReply) {
    const url = new URL(request.url, "http://localhost");
    const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const result = await business.dispatchHttp(request.method, url, request.headers as RequestHeaders, bytes);
    reply.code(result.status).headers(result.headers ?? {});
    if (result.headers?.location) return reply.send();
    if (result.stream) return reply.send(result.stream);
    if (result.raw) {
      if (!reply.hasHeader("cache-control")) reply.header("cache-control", "private, max-age=60");
      return reply.send(result.raw);
    }
    if ("error" in result.body && !result.body.requestId) result.body.requestId = request.id;
    return reply.send(result.body);
  }
  const schema = { hide: true };
  for (const [method, url, bodyLimit] of largeBodyRoutes) {
    app.route({ method, url, bodyLimit, schema, handler: handle });
  }
  app.all("/api/*", { schema }, handle);
}

export function buildHost(deps: StudioDependencies, business: BusinessApp) {
  const trust = deps.trustProxy ?? trustProxyFromEnv();
  const app = Fastify({
    frameworkErrors(_error, request, reply: FastifyReply) {
      reply.header("cache-control", "no-store").code(400).send({
        error: { code: "INVALID_REQUEST_BODY", message: "请求地址格式不正确" }, requestId: request.id,
      });
    },
    genReqId: () => randomUUID(), exposeHeadRoutes: false, bodyLimit: DEFAULT_REQUEST_BODY_MAX_BYTES,
    // Once a trusted peer has supplied the chain, use its first address as before.
    trustProxy: trust === "auto" ? (address, hop) => hop > 0 || isLoopbackProxy(address) : trust,
  });
  app.addHook("onClose", async () => business.queue.close());
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  const parseOptions = { sameSite: "lax" as const, decode: (value: string) => value };
  app.register(cookie, { parseOptions });
  app.register(multipart);
  app.register(rateLimit, { global: false });
  app.register(swagger, {
    openapi: { openapi: "3.1.0", info: { title: "PicAgent Studio", version: "1.0.0" } },
    transform: jsonSchemaTransform,
  });
  const serveStatic = createStaticAssetHandler(workspacePath("apps/web/dist"));
  app.after(() => installAccess(app, deps));
  app.register(async api => {
    // Keep request context when a route moves from the bridge to a native plugin.
    api.addHook("preHandler", (request, reply, done) => {
      if (!isApiPathname(request.url.split("?", 1)[0])) return done();
      runWithRequestTrace(request.id, request.headers, end => {
        reply.raw.once("close", end);
        done();
      });
    });
    // Authentication and account management accept JSON only. Bound even unexpected multipart payloads.
    api.removeContentTypeParser("multipart/form-data");
    api.addContentTypeParser("*", { parseAs: "buffer" }, (_req, _body, done) => {
      done(Object.assign(new Error("不支持的请求格式"), { statusCode: 415 }));
    });
    api.register(registerAuthRoutes, { deps });
    api.register(registerAdminQueueRoutes, { queue: business.queue });
    api.register(registerAdminUserRoutes, { service: deps.authService?.adminUsers, usage: business.usage });
    api.get("/api/openapi.json", { schema: { hide: true } }, async (_request, reply) => {
      reply.header("cache-control", "no-store");
      return api.swagger();
    });
    api.register(async bridge => installBridge(bridge, business));
    api.setNotFoundHandler(async (request, reply) => {
      if (request.method === "GET" && !isApiPathname(request.url.split("?")[0])) {
        const asset = await serveStatic(request.url);
        if (asset) return reply.type(asset.contentType).header("cache-control", asset.cacheControl).send(asset.bytes);
      }
      return notFound(request, reply);
    });
  });
  return Object.assign(app, {
    dispose: business.helpers.dispose,
    resumeInFlightViralVideoTasks: business.helpers.resumeInFlightViralVideoTasks,
  });
}
