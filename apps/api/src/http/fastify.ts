import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import { registerCreationRoutes, type CreationOptions } from "../routes/creation-routes.js";
import { PipelineRequest } from "./compatibility.js";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { workspacePath } from "@picagent/core/workspace-path";
import { getCurrentActor, resolveRequestActor, runWithRequestActor, type RequestActor } from "@picagent/core/auth/request-actor";
import { isLoopbackProxy, trustProxyFromEnv, type RequestHeaders } from "@picagent/core/auth/request-meta";
import type { ReadMemoryUsage } from "@picagent/core/auth/types";
import { errorMessages } from "@picagent/core/api-errors";
import type { AppResponse } from "@picagent/core/api-response";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { AuthError } from "@picagent/core/errors/auth";
import { DEFAULT_REQUEST_BODY_MAX_BYTES } from "../request-body-limit.js";
import { registerProductCardRoutes } from "../routes/product-card-routes.js";
import { registerProductOnboardingRoutes } from "../routes/product-onboarding-routes.js";
import { registerModelSettingsRoutes } from "../routes/model-settings-routes.js";
import { registerLibraryRoutes } from "../routes/library-routes.js";
import { registerPromptRoutes } from "../routes/prompt-routes.js";
import { registerPlatformRoutes } from "../routes/platform-routes.js";
import { registerAuthRoutes, sessionHeaders } from "../routes/auth-routes.js";
import type { QueueRuntime } from "@picagent/core/queue/runtime";
import { runWithRequestTrace } from "@picagent/core/observability";
import { registerAdminQueueRoutes } from "../routes/admin-queue-routes.js";
import { registerAdminUserRoutes } from "../routes/admin-user-routes.js";
import { createStaticAssetHandler } from "./static-assets.js";
import { requireRouteAccess } from "./request-access.js";
import { decodeParam, isApiPathname } from "./router.js";
import { errorHandler, notFound } from "./http-errors.js";

interface BusinessApp extends CreationOptions {
  queue: QueueRuntime;
  helpers: { dispose(): Promise<void>; resumeInFlightViralVideoTasks(): Promise<void> };
  usage: ReadMemoryUsage;
  dispatchHttp(method: string, url: URL, headers: RequestHeaders, body: Buffer): Promise<AppResponse>;
}

function parseRequestTarget(raw: string, route?: string) {
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\x00-\x1f\x7f#]/.test(raw)) return null;
  const pathname = raw.split("?", 1)[0];
  const search = raw.slice(pathname.length);
  const segments = pathname.split("/");
  for (let i = 1; i < segments.length; i++) {
    const part = decodeParam(segments[i]);
    if (part === null || /[\x00-\x1f\x7f\\]/.test(part) || part === "." || part === "..") return null;
    // An encoded separator must not introduce an API prefix or split a resource ID.
    if (i === 1 && part.includes("/")) return null;
    segments[i] = part.replaceAll("%", "%25").replaceAll("/", "%2F").replaceAll("?", "%3F");
  }
  const paths = new Set([pathname, segments.join("/")]);
  if (route && !route.endsWith("*")) paths.add(route);
  const candidates = [...paths];
  const isApi = candidates.some(isApiPathname);
  const isAuth = candidates.some(path => /^\/api\/(?:auth|admin)(?:\/|$)/i.test(path));
  return { pathname, search, candidates, isApi, isAuth };
}

declare module "fastify" {
  interface FastifyRequest {
    requestTarget: ReturnType<typeof parseRequestTarget>;
  }
}

function invalidTarget(request: FastifyRequest, reply: FastifyReply) {
  return reply.header("cache-control", "no-store").code(400).send({
    error: { code: "INVALID_REQUEST_BODY", message: "请求地址格式不正确" }, requestId: request.id,
  });
}

function installAccess(app: FastifyInstance, { authService }: StudioDependencies) {
  app.decorateRequest("requestTarget", null);
  app.addHook("onRequest", (request, reply, done) => {
    // Fastify uses the last forwarded protocol by default. The existing proxy
    // contract uses the first, and never downgrades a real TLS connection.
    const forwarded = request.headers["x-forwarded-proto"];
    if (typeof forwarded === "string") {
      request.headers["x-forwarded-proto"] = "encrypted" in request.socket && request.socket.encrypted
        ? "https" : forwarded.split(",")[0].trim().toLowerCase();
    }
    const route = request.routeOptions.url;
    const target = parseRequestTarget(request.url, route);
    if (!target) return invalidTarget(request, reply);
    request.requestTarget = target;
    const { pathname, search, candidates, isAuth } = target;
    if (!target.isApi) return done();
    if (isAuth) reply.header("cache-control", "no-store");

    function authorize(actor: RequestActor) {
      runWithRequestActor(actor, () => {
        try {
          for (const path of candidates) requireRouteAccess(request.method, path + search);
          if (route === "/api/openapi.json" && actor.kind === "offline_test" && process.env.NODE_ENV === "production") {
            throw new AuthError("UNAUTHORIZED", 401);
          }
        } catch (error) {
          return done(error as Error);
        }
        done();
      });
    }
    if (request.raw instanceof PipelineRequest) return authorize(getCurrentActor());
    if (!authService) return authorize({ kind: "offline_test" });
    // The session handler returns the full snapshot itself, without a second DB read.
    if (request.method === "GET" && pathname === "/api/auth/session") return authorize({ kind: "guest" });
    resolveRequestActor(authService, sessionHeaders(request, authService)).then(authorize, done);
  });
}

function installBridge(app: FastifyInstance, business: BusinessApp) {
  // Only this child scope needs the original bytes for the legacy JSON parser.
  // Fastify's buffer reader enforces the same total limit for fixed and chunked bodies.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  async function handle(request: FastifyRequest, reply: FastifyReply) {
    const target = request.requestTarget;
    if (!target) return invalidTarget(request, reply);
    const url = new URL("http://localhost" + target.pathname + target.search);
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
  app.all("/api/*", { schema }, handle);
}

export function buildHost(deps: StudioDependencies, business: BusinessApp) {
  const trust = deps.trustProxy ?? trustProxyFromEnv();
  const app = Fastify({
    // Restore thumbnails carry the entire encoded storage key in one path parameter.
    routerOptions: { maxParamLength: 1024 },
    frameworkErrors(_error, request, reply: FastifyReply) {
      // Bad percent escapes fail in the router before the library plugin can map them.
      if (request.url.startsWith("/api/library/resources/")) {
        const code = "LIBRARY_RESOURCE_NOT_FOUND";
        reply.header("cache-control", "no-store").code(404).send({
          error: { code, message: errorMessages[code] }, requestId: request.id,
        });
        return;
      }
      invalidTarget(request, reply);
    },
    genReqId: () => randomUUID(), exposeHeadRoutes: false, bodyLimit: DEFAULT_REQUEST_BODY_MAX_BYTES,
    // Once a trusted peer has supplied the chain, use its first address as before.
    trustProxy: trust === "auto" ? (address, hop) => hop > 0 || isLoopbackProxy(address) : trust,
  });
  if (!deps.queue) app.addHook("onClose", async () => business.queue.close());
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  const parseOptions = { sameSite: "lax" as const, decode: (value: string) => value };
  app.register(cookie, { parseOptions });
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
      if (!request.requestTarget?.isApi) return done();
      runWithRequestTrace(request.id, request.headers, end => {
        reply.raw.once("close", end);
        done();
      });
    });
    // Authentication and account management accept JSON only. Bound even unexpected multipart payloads.
    api.removeContentTypeParser(["text/plain", "application/json"]);
    const parseJson = api.getDefaultJsonParser("error", "error");
    api.addContentTypeParser<string>("application/json", { parseAs: "string" }, (request, body, done) => {
      if (!body.trim()) return done(null, undefined);
      parseJson(request, body, done);
    });
    api.addContentTypeParser("*", { parseAs: "buffer" }, (_req, _body, done) => {
      done(Object.assign(new Error("不支持的请求格式"), { statusCode: 415 }));
    });
    api.register(registerAuthRoutes, { deps });
    api.register(registerAdminQueueRoutes, { queue: business.queue });
    api.register(registerAdminUserRoutes, { service: deps.authService?.adminUsers, usage: business.usage });
    api.register(async resources => {
      const { productCards, productOnboarding } = business.services;
      resources.register(registerProductCardRoutes, { productCards });
      resources.register(registerProductOnboardingRoutes, { productOnboarding });
      resources.register(registerModelSettingsRoutes, { modelSettings: deps.modelSettings });
      resources.register(registerLibraryRoutes, { libraryRepository: deps.libraryRepository, storage: deps.storage });
      resources.register(registerPromptRoutes, { promptRepository: deps.promptRepository, ragClient: deps.ragClient });
      resources.register(registerPlatformRoutes, { platformRepository: deps.platformRepository });
    });
    api.get("/api/openapi.json", { schema: { hide: true } }, async (_request, reply) => {
      reply.header("cache-control", "no-store");
      return api.swagger();
    });
    api.register(registerCreationRoutes, business);
    api.register(async bridge => installBridge(bridge, business));
    api.setNotFoundHandler(async (request, reply) => {
      const target = request.requestTarget;
      if (!target) return invalidTarget(request, reply);
      if (request.method === "GET" && !target.isApi) {
        const asset = await serveStatic(target.pathname);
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
