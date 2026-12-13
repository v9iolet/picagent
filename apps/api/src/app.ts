import { buildHost } from "./http/fastify.js";
import { injectNativeRequest } from "./http/compatibility.js";
import type { FastifyInstance } from "fastify";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { registerHookRoutes } from "./routes/viral-video-hook-routes.js";
import { hasValidUuids } from "@picagent/core/http/validators";
import { getCurrentActor, requireAuthenticatedActor, resolveRequestActor, runWithRequestActor } from "@picagent/core/auth/request-actor";
import { requireRouteAccess } from "./http/request-access.js";
import { AuthError } from "@picagent/core/errors/auth";
import { dispatchInputImageUpload } from "./multipart.js";
import { dispatchJsonRequest } from "./http/json-request.js";
import { fail } from "@picagent/core/api-errors";
import type { AppResponse } from "@picagent/core/api-response";
import type { UploadFile } from "@picagent/core/types";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { createRouter, isApiPathname } from "./http/router.js";
import type { ConnectionMeta, RequestHeaders } from "@picagent/core/auth/request-meta";
import { createStudioServices } from "@picagent/core/services/studio-services";
import { registerSuiteRoutes } from "./routes/suite-routes.js";
import { registerReverseRoutes } from "./routes/reverse-routes.js";
import { registerLibraryRoutes } from "./routes/library-routes.js";
import { registerPromptRoutes } from "./routes/prompt-routes.js";
import { registerPlanRoutes } from "./routes/plan-routes.js";
import { registerDeliveryRoutes } from "./routes/delivery-routes.js";
import { registerTaskRoutes } from "./routes/task-routes.js";
import { registerReplicaRoutes } from "./routes/replica-routes.js";
import { registerImageEditorRoutes } from "./routes/image-editor-routes.js";
import { registerCreatorRoutes } from "./routes/viral-video-creator-routes.js";
import { registerViralVideoScriptingRoutes } from "./routes/viral-video-scripting-routes.js";
import { registerAplusRoutes } from "./routes/aplus-routes.js";

import { registerViralVideoRoutes } from "./routes/viral-video-routes.js";

export type { AppResponse } from "@picagent/core/api-response";

type RequestOptions = ConnectionMeta & { headers?: RequestHeaders; body?: unknown };

export interface SuiteStudioApp {
  fastify: FastifyInstance;
  resumeInFlightViralVideoTasks(): Promise<void>;
  dispose(): Promise<void>;
  request(method: string, path: string, options?: RequestOptions): Promise<AppResponse>;
  requestHttp(method: string, url: URL, headers: RequestHeaders, readBody: () => Promise<Buffer | null>, meta?: ConnectionMeta): Promise<AppResponse | null>;
  authorize(headers?: RequestHeaders): Promise<AppResponse | null>;
  upload(suiteId: string, file: UploadFile, headers?: RequestHeaders): Promise<AppResponse>;
  preview(suiteId: string, imageId: string, kind: "original" | "thumbnail", headers?: RequestHeaders): Promise<AppResponse>;
  previewBaseVersion(suiteId: string, imageId: string, versionId: string, headers?: RequestHeaders): Promise<AppResponse>;
  previewTaskVersion(taskId: string, versionId: string, delivery?: boolean, headers?: RequestHeaders): Promise<AppResponse>;
  previewLibraryResource(resourceId: string, headers?: RequestHeaders): Promise<AppResponse>;
  previewReverseReference(planId: string, referenceId: string, kind?: "original" | "thumbnail", headers?: RequestHeaders): Promise<AppResponse>;
  previewReplicaReference(suiteId: string, referenceId: string, kind?: "original" | "thumbnail", headers?: RequestHeaders): Promise<AppResponse>;
}

export function hasValidTaskVersionIds(taskId: string, versionId: string): boolean {
  return hasValidUuids(taskId, versionId);
}

function createBusinessApp(deps: StudioDependencies) {
  const router = createRouter({ decodeParams: false, async authorize({ params, pathname }) {
    if (getCurrentActor().kind !== "user") return null;
    if (params.suiteId && (!hasValidUuids(params.suiteId) || !await deps.repository.getSuite(params.suiteId))) return fail("INVALID_SUITE_ID", 404);
    if (pathname.startsWith("/api/suite-tasks/")) {
      const task = hasValidUuids(params.taskId) && await deps.taskRepository?.getTask(params.taskId);
      if (!task || !await deps.repository.getSuite(task.suiteId)) return fail("INVALID_SUITE_TASK", 404);
    }
    return null;
  } });
  // Background pipelines call business routes after submission, without a browser session.
  const services = createStudioServices(deps, dispatchBusinessRequest);
  const { upload, preview, previewBaseVersion } = registerSuiteRoutes(router, services);
  const { previewReverseReference } = registerReverseRoutes(router, services);
  const { previewLibraryResource } = registerLibraryRoutes(router, services);
  const usage = (id: string) => ({
    productCardCount: services.productCardRepository instanceof MemoryProductCardRepository ? services.productCardRepository.countOwned(id) : 0,
    suiteBatchCount: deps.repository instanceof MemorySuiteRepository ? deps.repository.countOwned(id) : 0,
  });
  registerPromptRoutes(router, services);
  registerPlanRoutes(router, services);
  registerDeliveryRoutes(router, services);
  const { previewTaskVersion } = registerTaskRoutes(router, services);
  registerReplicaRoutes(router, services);
  registerImageEditorRoutes(router, services);
  registerAplusRoutes(router, services);
  registerCreatorRoutes(router, services);
  registerViralVideoScriptingRoutes(router, services);
  registerHookRoutes(router, services.viralVideoRepository, deps.storage);

  const viral = registerViralVideoRoutes(router, services);

  function guarded<T>(headers: RequestHeaders = {}, access: () => void, run: () => Promise<T>): Promise<T | AppResponse> {
    if (!deps.authService) return runWithRequestActor({ kind: "offline_test" }, run);
    return resolveRequestActor(deps.authService, headers).then(actor => runWithRequestActor(actor, async () => {
      try {
        access();
        return await run();
      } catch (error) {
        if (!(error instanceof AuthError)) throw error;
        return { ...fail(error.code, error.status), headers: { "cache-control": "no-store" } };
      }
    }));
  }

  function authenticated<T>(headers: RequestHeaders | undefined, run: () => Promise<T>) {
    return guarded(headers, requireAuthenticatedActor, run);
  }

  async function dispatchHttp(method: string, url: URL, headers: RequestHeaders, body: Buffer) {
    const path = url.pathname + url.search;
    if (method === "POST") {
      const uploaded = await dispatchInputImageUpload({ request: dispatchBusinessRequest, upload }, url.pathname, body, headers);
      if (uploaded) return uploaded;
      if (url.pathname === "/api/viral-video/hooks/upload") return dispatchBusinessRequest(method, path, { headers, body });
    }
    return dispatchJsonRequest(dispatchBusinessRequest, method, url, headers, body);
  }

  async function dispatchBusinessRequest(method: string, path: string, options: RequestOptions = {}): Promise<AppResponse> {
    const routed = router.handle(method, path, options);
    if (routed) return routed;
    if (/^\/api\/listing-copies(?:[/?]|$)/.test(path)) return services.listing.request(method, path, options.body);
    if (/^\/api\/product-cards(?:[/?]|$)/.test(path)) return services.productCards.request(method, path, options.body);
    if (/^\/api\/product-onboarding\/sessions(?:[/?]|$)/.test(path)) return services.productOnboarding.request(method, path, options.body);
    if (path === "/api/model-settings" || path.startsWith("/api/model-settings/")) {
      return deps.modelSettings ? deps.modelSettings.request(method, path, options.body) : fail("NOT_FOUND", 404);
    }
    if (path.startsWith("/api/image-editor/")) {
      return deps.imageEditorApi ? deps.imageEditorApi.request(method, path, options) : fail("IMAGE_EDITOR_NOT_CONFIGURED", 503);
    }
    return fail("NOT_FOUND", 404);
  }

  const helpers: Omit<SuiteStudioApp, "request" | "requestHttp" | "fastify"> = {
    authorize: (headers) => authenticated(headers, async () => null), dispose: viral.dispose, resumeInFlightViralVideoTasks: viral.resumeInFlightViralVideoTasks,
    upload: (id, file, headers) => authenticated(headers, () => upload(id, file)),
    preview: (id, imageId, kind, headers) => authenticated(headers, () => preview(id, imageId, kind)),
    previewBaseVersion: (id, imageId, versionId, headers) => authenticated(headers, () => previewBaseVersion(id, imageId, versionId)),
    previewTaskVersion: (id, versionId, delivery, headers) => authenticated(headers, () => previewTaskVersion(id, versionId, delivery)),
    previewLibraryResource: (id, headers) => authenticated(headers, () => previewLibraryResource(id)),
    previewReverseReference: (id, ref, kind, headers) => authenticated(headers, () => previewReverseReference(id, ref, kind)),
    previewReplicaReference: (id, ref, kind, headers) => authenticated(headers, () => services.replicaPipeline.previewReference(id, ref, kind)),
  };
  return { helpers, usage, queue: services.queue, guarded, dispatchHttp, dispatchBusinessRequest };
}

export function createFastifyApp(deps: StudioDependencies) {
  const business = createBusinessApp(deps);
  return buildHost(deps, business);
}

// Keep direct access to domain objects (including unconsumed streams) in legacy tests.
// Native endpoints always use Fastify, including when called through requestHttp.
export function createSuiteStudioApp(deps: StudioDependencies): SuiteStudioApp {
  const business = createBusinessApp(deps);
  const fastify = buildHost(deps, business);
  const native = (path: string) => /^\/api\/(?:auth|admin|health|openapi\.json)(?:[/?]|$)/i.test(path);
  return {
    ...business.helpers, fastify,
    async dispose() {
      await fastify.close();
      await business.helpers.dispose();
    },
    async request(method, path, options = {}) {
      if (!isApiPathname(path.split("?", 1)[0])) return fail("NOT_FOUND", 404);
      if (native(path)) return injectNativeRequest(fastify, method, path, options, deps);
      return business.guarded(options.headers, () => requireRouteAccess(method, path),
        () => business.dispatchBusinessRequest(method, path, options));
    },
    async requestHttp(verb, url, headers, readBody, meta) {
      const method = verb.toUpperCase();
      const path = url.pathname + url.search;
      if (native(path)) return injectNativeRequest(fastify, method, path, { headers, ...meta }, deps, readBody);
      return business.guarded(headers, () => requireRouteAccess(method, path), async () => {
        if (method === "GET") return business.dispatchBusinessRequest(method, path, { headers });
        const body = await readBody();
        return body === null ? null : business.dispatchHttp(method, url, headers, body);
      });
    },
  };
}
