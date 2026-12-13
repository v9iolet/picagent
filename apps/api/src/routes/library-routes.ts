import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import type { LibraryResource } from "@picagent/core/types";
import { workspaceOwnerId, isRegularUser, requireAdminActor } from "@picagent/core/auth/request-actor";
import { previewStorageObject } from "@picagent/core/http/binary-response";
import { fail } from "@picagent/core/api-errors";
import { resolvePromptTemplateUsedBy } from "@picagent/core/prompt-library";
import {
  libraryAssetSchema, libraryDeleteSchema, libraryListSchema, libraryParamsSchema as params, libraryStatusSchema,
} from "@picagent/shared/resource-schemas";
import { isPromptResource } from "../http/request-access.js";
import { sendResource } from "../http/resource-response.js";
import { decodeParam, type Router } from "../http/router.js";
import { ok, asRecord } from "@picagent/core/api-response";
import type { StudioServices } from "@picagent/core/services/studio-services";

const enrichLibraryResource = (resource: LibraryResource): LibraryResource => {
  if (resource.resourceType !== "prompt_template") {
    return workspaceOwnerId() ? { ...resource, previewUrl: `/api/library/resources/${encodeURIComponent(resource.id)}/preview` } : resource;
  }
  const source = resource.source && typeof resource.source === "object" ? resource.source : {};
  const usedBy = Array.isArray(resource.usedBy)
    ? resource.usedBy
    : resolvePromptTemplateUsedBy({
      code: typeof source.code === "string" ? source.code : null,
      stage: resource.stage,
      applicability: source.applicability && typeof source.applicability === "object" ? (source.applicability as Record<string, unknown>) : null,
    });
  return { ...resource, usedBy, source: { ...source, usedBy } };
};

export const registerLibraryRoutes: FastifyPluginAsyncZod<Pick<StudioDependencies, "libraryRepository" | "storage">> =
async (app, { libraryRepository: repo, storage }) => {
  const base = "/api/library/resources";
  const item = base + "/:resourceId";
  const missing = () => fail("LIBRARY_RESOURCE_NOT_FOUND", 404);
  app.addHook("onRequest", async (req, reply) => {
    const { resourceId } = req.params as { resourceId?: string };
    if (resourceId && isPromptResource(resourceId)) requireAdminActor();
    if (!repo) return sendResource(reply, fail("LIBRARY_REPOSITORY_NOT_CONFIGURED", 503));
  });
  app.setErrorHandler((error, _req, reply) => {
    if (!(error instanceof Error) || error.message !== "LIBRARY_RESOURCE_FORBIDDEN") throw error;
    return sendResource(reply, fail("LIBRARY_RESOURCE_FORBIDDEN", 403, "提示词模板不支持在图片资源库中删除"));
  });
  for (const url of [base, "/api/library/assets"]) {
    app.get(url, { schema: { querystring: libraryListSchema } }, async req => {
      if (req.query.resourceType === "prompt_template") requireAdminActor();
      const scope = url !== base || isRegularUser() ? "image" : req.query.scope;
      const listed = await repo!.listResources({ ...req.query, scope });
      return { data: { ...listed, items: listed.items.map(enrichLibraryResource) }, requestId: req.id };
    });
  }
  app.get(item + "/preview", { schema: { params } }, async (req, reply) => {
    const resource = await repo!.getResource(req.params.resourceId, { includeDeleted: true });
    if (!resource) return sendResource(reply, missing());
    if (resource.resourceType === "prompt_template") requireAdminActor();
    const target = await repo!.getPreviewObject(resource.id);
    return sendResource(reply, target
      ? await previewStorageObject(storage, target.objectKey, { headers: { "cache-control": "no-store" } })
      : fail("OBJECT_NOT_FOUND", 404));
  });
  app.get(item, { schema: { params } }, async (req, reply) => {
    const resource = await repo!.getResource(req.params.resourceId);
    if (!resource) return sendResource(reply, missing());
    if (resource.resourceType === "prompt_template") requireAdminActor();
    return { data: enrichLibraryResource(resource), requestId: req.id };
  });
  app.post(item + "/status", { schema: { params, body: libraryStatusSchema } }, async (req, reply) => {
    const data = await repo!.setResourceStatus(req.params.resourceId, req.body.status);
    return data ? { data, requestId: req.id } : sendResource(reply, missing());
  });
  app.delete(item, { schema: { params } }, async (req, reply) => {
    const data = await repo!.deleteResource(req.params.resourceId);
    return data ? { data, requestId: req.id } : sendResource(reply, missing());
  });
  app.post(base + "/batch-delete", { schema: { body: libraryDeleteSchema } }, async (req, reply) => {
    if (req.body.ids.some(isPromptResource)) requireAdminActor();
    const data = await repo!.deleteResources(req.body.ids);
    if (!data.deletedIds.length && !data.alreadyDeletedIds.length && data.notFoundIds.length) {
      return sendResource(reply, missing());
    }
    return { data, requestId: req.id };
  });
  app.post("/api/library/reverse-reference-assets", { schema: { body: libraryAssetSchema } }, async (req, reply) => {
    const { suiteId, objectKey } = req.body;
    if (suiteId !== null && !await repo!.ownsSuite(suiteId)) return sendResource(reply, fail("INVALID_SUITE_ID", 404));
    if (workspaceOwnerId()) {
      const [prefix, sourceSuiteId, ...parts] = objectKey.split("/");
      if (!["suites", "replicas"].includes(prefix) || !parts.length || parts.some(part => !part || part === ".." || part === ".")
        || !await repo!.ownsSuite(sourceSuiteId ?? "")) return sendResource(reply, missing());
    }
    const data = await repo!.createReverseReferenceAsset(req.body);
    return reply.code(201).send({ data, requestId: req.id });
  });
};

// Suite references stay with the suite dispatcher until that domain is migrated.
export function registerSuiteLibraryReferences(router: Router, { deps }: StudioServices) {
  router.get(/^\/api\/suites\/(?<suiteId>[^/]+)\/library\/references(?:\/[^/]+)?$/, async ({ params, query }) => {
    if (!deps.libraryRepository) return fail("LIBRARY_REPOSITORY_NOT_CONFIGURED", 503);
    const suiteId = decodeParam(params.suiteId);
    if (!suiteId || !await deps.libraryRepository.ownsSuite(suiteId)) return fail("INVALID_SUITE_ID", 404);

    const references = await deps.libraryRepository.listReferences(suiteId, (query.get("targetType") as "plan" | "task" | null) ?? undefined, query.get("targetId") ?? undefined);
    return ok(isRegularUser() ? references.filter(ref => ref.resourceType !== "prompt_template") : references);
  });

  router.post("/api/suites/:suiteId/library/references", async ({ params, idempotencyKey, body: requestBody }) => {
    if (!deps.libraryRepository) return fail("LIBRARY_REPOSITORY_NOT_CONFIGURED", 503);
    if (!idempotencyKey) return fail("MISSING_IDEMPOTENCY_KEY");
    const suiteId = decodeParam(params.suiteId);
    if (!suiteId || !await deps.libraryRepository.ownsSuite(suiteId)) return fail("INVALID_SUITE_ID", 404);
    const body = asRecord(requestBody, { allowArrays: true });
    if (typeof body.resourceId !== "string" || (body.targetType !== "plan" && body.targetType !== "task") || typeof body.targetId !== "string") return fail("LIBRARY_RESOURCE_NOT_FOUND");
    if (isPromptResource(body.resourceId)) requireAdminActor();
    const resource = await deps.libraryRepository.getResource(body.resourceId);
    if (!resource) return fail("LIBRARY_RESOURCE_NOT_FOUND", 404);
    if (resource.resourceType === "prompt_template") requireAdminActor();
    try {
      const result = await deps.libraryRepository.createReference({ suiteId, resourceId: body.resourceId, targetType: body.targetType, targetId: body.targetId, idempotencyKey, createdBy: typeof body.createdBy === "string" ? body.createdBy : null });
      return ok(result.reference, result.duplicate ? 200 : 201);
    } catch (error) {
      const code = error instanceof Error ? error.message : "LIBRARY_RESOURCE_NOT_FOUND";
      return fail(code, code === "LIBRARY_RESOURCE_FORBIDDEN" || code === "LIBRARY_TARGET_NOT_FOUND" ? 403 : code === "LIBRARY_RESOURCE_NOT_FOUND" ? 404 : 409);
    }
  });

  router.delete("/api/suites/:suiteId/library/references/:referenceId", async ({ params }) => {
    if (!deps.libraryRepository) return fail("LIBRARY_REPOSITORY_NOT_CONFIGURED", 503);
    const suiteId = decodeParam(params.suiteId);
    const referenceId = decodeParam(params.referenceId);
    if (!suiteId || !referenceId) return fail("LIBRARY_RESOURCE_NOT_FOUND", 404);
    if (!await deps.libraryRepository.ownsSuite(suiteId)) return fail("INVALID_SUITE_ID", 404);
    const archived = await deps.libraryRepository.archiveReference(suiteId, referenceId);
    if (archived?.resourceType === "prompt_template" && isRegularUser()) return ok({ id: archived.id, archivedAt: archived.archivedAt });
    return archived ? ok(archived) : fail("LIBRARY_RESOURCE_NOT_FOUND", 404);
  });
}
