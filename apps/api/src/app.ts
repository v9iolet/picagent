import { buildHost } from "./http/fastify.js";
import { injectNativeRequest } from "./http/compatibility.js";
import type { FastifyInstance } from "fastify";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { hasValidUuids } from "@picagent/core/http/validators";
import { getCurrentActor, requireAuthenticatedActor, resolveRequestActor, runWithRequestActor } from "@picagent/core/auth/request-actor";
import { requireRouteAccess } from "./http/request-access.js";
import { AuthError } from "@picagent/core/errors/auth";
import { createSuiteUpload } from "./routes/suite-routes.js";
import { createViralPipeline } from "@picagent/core/viral-video/pipeline";
import { HookInputError, uploadHookMedia } from "@picagent/core/viral-video/hook-media";
import { ok } from "@picagent/core/api-response";
import { dispatchJsonRequest } from "./http/json-request.js";
import { fail } from "@picagent/core/api-errors";
import type { AppResponse } from "@picagent/core/api-response";
import type { UploadFile } from "@picagent/core/types";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { createRouter, isApiPathname } from "./http/router.js";
import type { ConnectionMeta, RequestHeaders } from "@picagent/core/auth/request-meta";
import { createStudioServices } from "@picagent/core/services/studio-services";
import { registerLibraryRoutes } from "./routes/library-routes.js";
import { registerPromptRoutes } from "./routes/prompt-routes.js";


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
  const router = createRouter({ decodeParams: false, async authorize({ params }) {
    // Suite library references remain on the legacy resource router.
    if (getCurrentActor().kind === "user" && params.suiteId &&
        (!hasValidUuids(params.suiteId) || !await deps.repository.getSuite(params.suiteId))) return fail("INVALID_SUITE_ID", 404);
    return null;
  } });
  // Pipeline requests have a workspace owner but no HTTP session.
  const services = createStudioServices(deps, (method, path, options = {}) =>
    injectNativeRequest(fastify, method, path, options, deps, undefined, true));
  const upload = createSuiteUpload(services);
  const viral = createViralPipeline(services);
  const { previewLibraryResource } = registerLibraryRoutes(router, services);
  const usage = (id: string) => ({
    productCardCount: services.productCardRepository instanceof MemoryProductCardRepository ? services.productCardRepository.countOwned(id) : 0,
    suiteBatchCount: deps.repository instanceof MemorySuiteRepository ? deps.repository.countOwned(id) : 0,
  });
  registerPromptRoutes(router, services);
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
    return dispatchJsonRequest(dispatchBusinessRequest, method, url, headers, body);
  }

  async function dispatchBusinessRequest(method: string, path: string, options: RequestOptions = {}): Promise<AppResponse> {
    const routed = router.handle(method, path, options);
    if (routed) return routed;
    if (/^\/api\/product-cards(?:[/?]|$)/.test(path)) return services.productCards.request(method, path, options.body);
    if (/^\/api\/product-onboarding\/sessions(?:[/?]|$)/.test(path)) return services.productOnboarding.request(method, path, options.body);
    if (path === "/api/model-settings" || path.startsWith("/api/model-settings/")) {
      return deps.modelSettings ? deps.modelSettings.request(method, path, options.body) : fail("NOT_FOUND", 404);
    }
    return fail("NOT_FOUND", 404);
  }

  const preview = (path: string, headers?: RequestHeaders) => injectNativeRequest(fastify, "GET", path, { headers }, deps);
  const helpers: Omit<SuiteStudioApp, "request" | "requestHttp" | "fastify"> = {
    authorize: (headers) => authenticated(headers, async () => null), dispose: viral.dispose, resumeInFlightViralVideoTasks: viral.resumeInFlightViralVideoTasks,
    upload: (id, file, headers) => authenticated(headers, () => upload(id, file)),
    preview: (id, imageId, kind, headers) => preview(`/api/suites/${id}/input-images/${imageId}/preview/${kind}`, headers),
    previewBaseVersion: (id, imageId, versionId, headers) => preview(`/api/suites/${id}/input-images/${imageId}/base-versions/${versionId}/preview`, headers),
    previewTaskVersion: (id, versionId, delivery, headers) => preview(`/api/suite-tasks/${id}/versions/${versionId}/preview${delivery ? "/delivery" : ""}`, headers),
    previewLibraryResource: (id, headers) => authenticated(headers, () => previewLibraryResource(id)),
    previewReverseReference: (id, ref, kind, headers) => preview(`/api/reverse-plans/${id}/references/${ref}/preview/${kind ?? "thumbnail"}`, headers),
    previewReplicaReference: (id, ref, kind, headers) => preview(`/api/replicas/${id}/references/${ref}/preview/${kind ?? "thumbnail"}`, headers),
  };
  const fastify: ReturnType<typeof buildHost> = buildHost(deps, { helpers, usage, dispatchHttp, services, viral, upload });
  return { helpers, fastify, guarded, dispatchHttp, dispatchBusinessRequest };
}

export function createFastifyApp(deps: StudioDependencies) {
  return createBusinessApp(deps).fastify;
}

// Keep direct access to domain objects (including unconsumed streams) in legacy tests.
// Native endpoints always use Fastify, including when called through requestHttp.
export function createSuiteStudioApp(deps: StudioDependencies): SuiteStudioApp {
  const business = createBusinessApp(deps);
  const { fastify } = business;
  const native = (path: string) => /^\/api\/(?:auth|admin|health|suites|suite-tasks|plan-attempts|category-prompt-requests|generation-attempts|generation-batches|listing-copies|reverse-plans|replicas|aplus|image-editor|viral-video|openapi\.json)(?:[/?]|$)/i.test(path);
  return {
    ...business.helpers, fastify,
    async dispose() {
      await fastify.close();
      await business.helpers.dispose();
    },
    async request(method, path, options = {}) {
      if (!isApiPathname(path.split("?", 1)[0])) return fail("NOT_FOUND", 404);
      // The in-process API also accepts a pre-parsed form and preserves domain errors.
      if (method === "POST" && path === "/api/viral-video/hooks/upload" && options.body instanceof FormData) {
        const form = options.body;
        return business.guarded(options.headers, requireAuthenticatedActor, async () => {
          try { return ok(await uploadHookMedia(deps.storage, form), 201); }
          catch (error) {
            if (error instanceof HookInputError) return fail(error.code, 400, error.message);
            throw error;
          }
        });
      }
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
