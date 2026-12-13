import { buildHost } from "./http/fastify.js";
import { injectNativeRequest } from "./http/compatibility.js";
import type { FastifyInstance } from "fastify";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { hasValidUuids } from "@picagent/core/http/validators";
import { requireAuthenticatedActor, resolveRequestActor, runWithRequestActor } from "@picagent/core/auth/request-actor";
import { AuthError } from "@picagent/core/errors/auth";
import { createSuiteUpload } from "./routes/suite-routes.js";
import { fail } from "@picagent/core/api-errors";
import type { AppResponse } from "@picagent/core/api-response";
import type { UploadFile } from "@picagent/core/types";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { decodeParam, isApiPathname } from "./http/path.js";
import type { ConnectionMeta, RequestHeaders } from "@picagent/core/auth/request-meta";
import { createStudioServices } from "@picagent/core/services/studio-services";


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
  const services = createStudioServices(deps);
  const upload = createSuiteUpload(services);
  const { viral } = services;
  const usage = (id: string) => ({
    productCardCount: services.productCardRepository instanceof MemoryProductCardRepository ? services.productCardRepository.countOwned(id) : 0,
    suiteBatchCount: deps.repository instanceof MemorySuiteRepository ? deps.repository.countOwned(id) : 0,
  });
  function authenticated<T>(headers: RequestHeaders = {}, run: () => Promise<T>): Promise<T | AppResponse> {
    if (!deps.authService) return runWithRequestActor({ kind: "offline_test" }, run);
    return resolveRequestActor(deps.authService, headers).then(actor => runWithRequestActor(actor, async () => {
      try {
        requireAuthenticatedActor();
        return await run();
      } catch (error) {
        if (!(error instanceof AuthError)) throw error;
        return { ...fail(error.code, error.status), headers: { "cache-control": "no-store" } };
      }
    }));
  }

  const preview = (path: string, headers?: RequestHeaders) => injectNativeRequest(fastify, "GET", path, { headers }, deps);
  const helpers: Omit<SuiteStudioApp, "request" | "requestHttp" | "fastify"> = {
    authorize: (headers) => authenticated(headers, async () => null), dispose: () => fastify.close(), resumeInFlightViralVideoTasks: viral.resumeInFlightViralVideoTasks,
    upload: (id, file, headers) => authenticated(headers, () => upload(id, file)),
    preview: (id, imageId, kind, headers) => preview(`/api/suites/${id}/input-images/${imageId}/preview/${kind}`, headers),
    previewBaseVersion: (id, imageId, versionId, headers) => preview(`/api/suites/${id}/input-images/${imageId}/base-versions/${versionId}/preview`, headers),
    previewTaskVersion: (id, versionId, delivery, headers) => preview(`/api/suite-tasks/${id}/versions/${versionId}/preview${delivery ? "/delivery" : ""}`, headers),
    previewLibraryResource: (id, headers) =>
      injectNativeRequest(fastify, "GET", `/api/library/resources/${encodeURIComponent(decodeParam(id) ?? id)}/preview`, { headers }, deps),
    previewReverseReference: (id, ref, kind, headers) => preview(`/api/reverse-plans/${id}/references/${ref}/preview/${kind ?? "thumbnail"}`, headers),
    previewReplicaReference: (id, ref, kind, headers) => preview(`/api/replicas/${id}/references/${ref}/preview/${kind ?? "thumbnail"}`, headers),
  };
  const fastify: ReturnType<typeof buildHost> = buildHost(deps, { helpers, usage, queue: services.queue, services, upload });
  return { helpers, fastify };
}

export function createFastifyApp(deps: StudioDependencies) {
  return createBusinessApp(deps).fastify;
}

// Keep direct access to domain objects (including unconsumed streams) in legacy tests.
// Native endpoints always use Fastify, including when called through requestHttp.
export function createSuiteStudioApp(deps: StudioDependencies): SuiteStudioApp {
  const business = createBusinessApp(deps);
  const { fastify } = business;
  return {
    ...business.helpers, fastify,
    async request(method, path, options = {}) {
      if (!isApiPathname(path.split("?", 1)[0])) return fail("NOT_FOUND", 404);
      return injectNativeRequest(fastify, method, path, options, deps);
    },
    async requestHttp(verb, url, headers, readBody, meta) {
      const method = verb.toUpperCase();
      const path = url.pathname + url.search;
      return injectNativeRequest(fastify, method, path, { headers, ...meta }, deps, readBody);
    },
  };
}
