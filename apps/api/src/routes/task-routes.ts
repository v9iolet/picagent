import { recompositeTaskText } from "@picagent/core/services/suite-layout-tasks";
import { envelope } from "./auth-routes.js";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { previewStorageObject } from "@picagent/core/http/binary-response";
import { hasValidUuids } from "@picagent/core/http/validators";
import {
  planSnapshotView,
  taskView,
  taskAttemptView,
  taskSlotView,
  taskVersionView,
  taskBatchView,
  resolvePlanStyleGuide,
} from "@picagent/core/suite-views";
import { fail } from "@picagent/core/api-errors";
import { ok, asRecord } from "@picagent/core/api-response";
import { isProductImageResource, isStoredProductImageReference } from "@picagent/core/library-reference-policy";
import { createHash } from "node:crypto";
import { resolveSuiteRepairPreset } from "@picagent/shared/suite-repair-presets";
import { ADDITIONAL_PROMPT_MAX_LENGTH } from "@picagent/shared/workbench-delivery";
import type { TaskRepository, SuiteTask } from "@picagent/core/types";
import type { FastifyInstance } from "fastify";
import { input, keyed, respondKeyed, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";

export function registerTaskRoutes(app: FastifyInstance, {
  deps,
  loadSuiteImageEditChildren,
  createTaskBatch,
  audits,
  planGeneration,
}: StudioServices) {
  const previewTaskVersion = async (taskId: string, versionId: string, delivery = false) => {
    if (!hasValidUuids(taskId, versionId)) return fail("INVALID_TASK_VERSION", 404);
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await deps.taskRepository.getTask(taskId);
    if (!task || !await deps.repository.getSuite(task.suiteId)) return fail("INVALID_TASK_VERSION", 404);
    const history = await deps.taskRepository.listTaskVersions(taskId);
    const version = history.versions.find((item) => item.id === versionId);
    const objectKey = delivery ? version?.deliveryObjectKey : version?.objectKey;
    return objectKey ? previewStorageObject(deps.storage, objectKey) : fail("INVALID_TASK_VERSION", 404);
  };

  app.get("/api/suites/:suiteId/workbench", respond(async ({ params }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    if (suite.origin === "viral_video") return fail("INVALID_SUITE_ORIGIN", 400, "爆款视频批次暂不支持在生图画布中打开");
    const [inputImages, snapshot, tasks, batches, slots] = await Promise.all([
      deps.repository.getInputImages(suite.id),
      deps.planRepository?.getLatestSnapshot(suite.id) ?? Promise.resolve(null),
      deps.taskRepository.listTasks(suite.id),
      deps.taskRepository.listBatches(suite.id),
      deps.taskRepository.listSlots(suite.id),
    ]);
    const taskAggregates = await Promise.all(tasks.map(async (task) => {
      const history = await deps.taskRepository!.listTaskVersions(task.id);
      return { ...taskView(task), versions: history.versions.map(taskVersionView), attempts: history.attempts.map(taskAttemptView), slots: slots.filter((slot) => slot.taskId === task.id).map(taskSlotView) };
    }));
    const imageEditChildren = await loadSuiteImageEditChildren(tasks);
    const layout = await deps.taskRepository.getLayout(suite.id);
    const planStyleGuide = resolvePlanStyleGuide(snapshot);
    return ok({
      suite,
      inputImages,
      planSnapshot: snapshot ? planSnapshotView(snapshot) : null,
      tasks: taskAggregates,
      batches: batches.map(taskBatchView),
      imageEditChildren,
      layout,
      planStyleGuide,
      styleOverride: suite.styleOverride ?? null,
      effectiveStyleGuide: suite.styleOverride?.trim() || planStyleGuide,
    });
  }));

  app.post("/api/suites/:suiteId/tasks/custom", input(schemas.customTaskSchema, "CUSTOM_TASK_FIELDS_REQUIRED"), respond(async ({ params, idempotencyKey, body: requestBody }) => {
    if (!deps.taskRepository?.createCustomTask) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const body = asRecord(requestBody, { allowArrays: true });
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const promptDraft = typeof body.promptDraft === "string" ? body.promptDraft.trim() : "";
    const imageType = body.imageType === "main" ? "main" : "detail";
    const purpose = typeof body.purpose === "string" && body.purpose.trim() ? body.purpose.trim() : (imageType === "main" ? "自由补充主图" : "自由补充详情图");
    if (!title || !promptDraft) return fail("CUSTOM_TASK_FIELDS_REQUIRED", 400);
    const [snapshot, inputImages] = await Promise.all([
      deps.planRepository?.getLatestSnapshot(suite.id) ?? Promise.resolve(null),
      deps.repository.getInputImages(suite.id),
    ]);
    if (typeof body.sourceInputImageId === "string" && !inputImages.some(img => img.id === body.sourceInputImageId)) return fail("INVALID_INPUT_IMAGE", 404);
    const sourceInputImageId = body.sourceInputImageId === null ? null : typeof body.sourceInputImageId === "string" && inputImages.some((img) => img.id === body.sourceInputImageId)
      ? body.sourceInputImageId
      : (inputImages[0]?.id ?? null);
    const generationParams = body.generationParams && typeof body.generationParams === "object" && !Array.isArray(body.generationParams)
      ? body.generationParams as Record<string, unknown>
      : { ratio: imageType === "main" ? "1:1" : "3:4", size: "1K", quality: "medium" };
    const result = await deps.taskRepository.createCustomTask({
      suiteId: suite.id,
      planSnapshotId: snapshot?.id ?? null,
      imageType,
      title,
      purpose,
      promptDraft,
      sourceInputImageId,
      generationParams,
      idempotencyKey,
    });
    return ok(result.task, result.duplicate ? 200 : 201);
  }));

  app.post("/api/suites/:suiteId/tasks/batch-params", input(schemas.batchParamsSchema), respond(async ({ params, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const body = asRecord(requestBody, { allowArrays: true });
    const patch = body.generationParams && typeof body.generationParams === "object" && !Array.isArray(body.generationParams)
      ? body.generationParams as Record<string, unknown>
      : null;
    if (!patch || !Object.keys(patch).length) return fail("INVALID_EXPORT_OPTIONS", 400);
    const scope = body.imageType === "main" || body.imageType === "detail" ? body.imageType : "all";
    const explicitIds = Array.isArray(body.taskIds) ? new Set(body.taskIds.filter((id): id is string => typeof id === "string")) : null;
    const allTasks = await deps.taskRepository.listTasks(suite.id);
    if (explicitIds && [...explicitIds].some(id => !allTasks.some(task => task.id === id))) return fail("INVALID_SUITE_TASK", 404);
    const tasks = allTasks.filter((task) => {
      if (task.status === "archived") return false;
      if (explicitIds) return explicitIds.has(task.id);
      return scope === "all" ? true : task.imageType === scope;
    });
    const updated: SuiteTask[] = [];
    for (const task of tasks) {
      const next = await deps.taskRepository.updateTask(task.id, { generationParams: { ...task.generationParams, ...patch } });
      if (next) updated.push(next);
    }
    return ok({ updatedCount: updated.length, tasks: updated });
  }));

  app.post("/api/suites/:suiteId/tasks", input(schemas.planSnapshotSchema.nullish()), respond(async ({ params, body: requestBody }) => {
    return planGeneration.materialize({ suiteId: params.suiteId }, requestBody);
  }));

  app.patch("/api/suite-tasks/:taskId", input(schemas.taskPatchSchema), respond(async ({ params, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const body = asRecord(requestBody, { allowArrays: true });
    const patch: Parameters<TaskRepository["updateTask"]>[1] = {};
    for (const key of ["title", "purpose", "promptDraft"] as const) if (typeof body[key] === "string") patch[key] = body[key];
    if (typeof body.status === "string") patch.status = body.status as SuiteTask["status"];
    if (body.generationParams && typeof body.generationParams === "object" && !Array.isArray(body.generationParams)) patch.generationParams = body.generationParams as Record<string, unknown>;
    if (typeof body.sourceInputImageId === "string") {
      const current = await deps.taskRepository.getTask(params.taskId);
      if (!current) return fail("INVALID_SUITE_TASK", 404);
      const images = await deps.repository.getInputImages(current.suiteId);
      if (!images.some((image) => image.id === body.sourceInputImageId)) {
        return workspaceOwnerId() ? fail("INVALID_INPUT_IMAGE", 404) : fail("TASK_INVALID_SOURCE", 409);
      }
      if (current.status === "generating" || current.status === "archived") return fail("TASK_INVALID_SOURCE", 409);
      patch.sourceInputImageId = body.sourceInputImageId;
      if (current.sourceInputImageId !== patch.sourceInputImageId || current.sourceLibraryReferenceId) {
        patch.sourceRevision = (current.sourceRevision ?? 0) + 1;
        patch.sourceLibraryReferenceId = null;
        patch.sourceResourceVersionId = null;
        const params = { ...current.generationParams, ...patch.generationParams };
        delete params.productMaterialRefs;
        patch.generationParams = params;
      }
      if (current.status === "incomplete" || current.status === "failed") patch.status = "pending";
    }
    const task = await deps.taskRepository.updateTask(params.taskId, patch);
    return task ? ok(task) : fail("INVALID_SUITE_TASK", 404);
  }));

  app.post("/api/suite-tasks/:taskId/white-resource", keyed(schemas.whiteResourceSchema), respond(async ({ params, idempotencyKey, body: requestBody }) => {
    if (!deps.taskRepository || !deps.libraryRepository) return fail("LIBRARY_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await deps.taskRepository.getTask(params.taskId); if (!task) return fail("INVALID_SUITE_TASK", 404);
    if (task.status === "generating" || task.status === "archived") return fail("TASK_INVALID_SOURCE", 409);
    const body = asRecord(requestBody, { allowArrays: true });
    const resourceIds = Array.isArray(body.resourceIds) ? body.resourceIds.filter((item): item is string => typeof item === "string") : typeof body.resourceId === "string" ? [body.resourceId] : [];
    if (!resourceIds.length) return fail("LIBRARY_RESOURCE_NOT_FOUND", 404);
    if (resourceIds.length > 3) return fail("REVERSE_WHITE_RESOURCE_LIMIT", 409);
    const resources = await Promise.all(resourceIds.map((id) => deps.libraryRepository!.getResource(id)));
    if (resources.some((resource) => !resource)) return fail("LIBRARY_RESOURCE_NOT_FOUND", 404);
    if (resources.some((resource) => !isProductImageResource(resource!) || resource!.status !== "published")) return fail("LIBRARY_RESOURCE_FORBIDDEN", 403);
    try {
      const existing = await deps.libraryRepository.listReferences(task.suiteId, "task", task.id);
      const references = [];
      for (const [index, resource] of resources.entries()) {
        const result = await deps.libraryRepository.createReference({ suiteId: task.suiteId, resourceId: resource!.id, targetType: "task", targetId: task.id, idempotencyKey: `${idempotencyKey}:${resource!.id}` });
        references.push(result.reference);
        const source = result.reference.snapshot.source as Record<string, unknown> | undefined;
        if (typeof source?.objectKey !== "string") throw new Error("LIBRARY_RESOURCE_NOT_FOUND");
        (result.reference as typeof result.reference & { order?: number }).order = index + 1;
      }
      for (const stale of existing.filter((reference) => isStoredProductImageReference(reference) && !resourceIds.includes(reference.resourceId))) await deps.libraryRepository.archiveReference(task.suiteId, stale.id);
      const productMaterialRefs = references.map((reference, index) => ({ libraryReferenceId: reference.id, resourceId: reference.resourceId, resourceVersionId: reference.resourceVersionId, order: index + 1, title: String(reference.snapshot.title ?? "商品参考图"), previewUrl: typeof reference.snapshot.previewUrl === "string" ? reference.snapshot.previewUrl : `/api/library/resources/${encodeURIComponent(reference.resourceId)}/preview` }));
      const first = references[0];
      const updated = await deps.taskRepository.updateTask(task.id, { sourceInputImageId: null, sourceLibraryReferenceId: first.id, sourceResourceVersionId: first.resourceVersionId, sourceRevision: (task.sourceRevision ?? 0) + 1, generationParams: { ...task.generationParams, productMaterialRefs }, status: "pending" });
      const duplicate = references.every((reference) => existing.some((item) => item.id === reference.id));
      return ok({ task: updated, references, reference: first, duplicate }, duplicate ? 200 : 201);
    } catch (error) { const code = error instanceof Error ? error.message : "LIBRARY_RESOURCE_FORBIDDEN"; return fail(code, code === "LIBRARY_RESOURCE_NOT_FOUND" ? 404 : 403); }
  }));

  app.get("/api/suites/:suiteId/workbench/layout", respond(async ({ params }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    return ok(await deps.taskRepository.getLayout(params.suiteId));
  }));

  app.patch("/api/suites/:suiteId/workbench/layout", input(schemas.layoutSchema), respond(async ({ params, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const body = asRecord(requestBody, { allowArrays: true });
    const expectedVersion = Number(body.layoutVersion ?? 0);
    const viewport = body.viewport && typeof body.viewport === "object" ? body.viewport as { x: number; y: number; zoom: number } : { x: 0, y: 0, zoom: 1 };
    const nodes = Array.isArray(body.nodes) ? body.nodes : [];
    const groups = Array.isArray(body.groups) ? body.groups : [];
    try { return ok(await deps.taskRepository.saveLayout(params.suiteId, expectedVersion, { viewport, nodes: nodes as never, groups: groups as never })); }
    catch (error) { return fail(error instanceof Error && error.message === "LAYOUT_VERSION_CONFLICT" ? "LAYOUT_VERSION_CONFLICT" : "GENERATION_PERSIST_FAILED", error instanceof Error && error.message === "LAYOUT_VERSION_CONFLICT" ? 409 : 500); }
  }));

  app.post("/api/suites/:suiteId/generation", keyed(schemas.batchGenerationSchema.nullish()), respondKeyed(async ({ params, idempotencyKey, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const allTasks = await deps.taskRepository.listTasks(params.suiteId);
    const body = asRecord(requestBody, { allowArrays: true });
    const requested = Array.isArray(body.taskIds) ? body.taskIds.filter((id): id is string => typeof id === "string") : allTasks.filter((task) => task.status !== "archived").map((task) => task.id);
    if (requested.some(id => !allTasks.some(task => task.id === id))) return fail("INVALID_SUITE_TASK", 404);
    const tasks = allTasks.filter((task) => requested.includes(task.id) && task.status !== "archived");
    if (!tasks.length) return fail("NO_TASKS_TO_GENERATE", 409);
    try { const result = await createTaskBatch(params.suiteId, tasks, "batch", idempotencyKey); return ok({ batchId: result.batch.id, status: result.batch.status, requestedCount: result.batch.requestedCount }, result.duplicate ? 200 : 202); }
    catch (error) { return fail(error instanceof Error ? error.message : "TASK_INVALID_SOURCE", 409); }
  }));

  const suitePlanTask = async (id: string) => {
    const task = await deps.taskRepository?.getTask(id);
    if (!task || task.status === "archived" || task.originKind !== "suite_plan") return null;
    const suite = await deps.repository.getSuite(task.suiteId);
    return suite?.origin === "suite_studio" ? task : null;
  };
  const audit = input(schemas.taskVisualAuditSchema.optional());
  app.post("/api/tasks/:taskId/visual-audit", {
    ...audit,
    async preValidation(request) {
      if (request.body === undefined) request.body = {};
    },
    schema: { ...audit.schema, params: schemas.taskParamsSchema, response: { 202: envelope(schemas.taskVisualAuditResultSchema) } },
  }, respond(async ({ params, body }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await suitePlanTask(params.taskId);
    if (!task) return fail("INVALID_SUITE_TASK", 404);
    const { versionId } = schemas.taskVisualAuditSchema.parse(body ?? {});
    const { versions } = await deps.taskRepository.listTaskVersions(task.id);
    const current = versions.find(version => version.isCurrent);
    if (versionId && current?.id !== versionId) return fail("INVALID_TASK_VERSION", 404);
    if (!current || current.isFinal) return fail("TASK_CURRENT_VERSION_NOT_FOUND", 409);
    try {
      if (!await audits.request(task, current)) return fail("TASK_CURRENT_VERSION_NOT_FOUND", 409);
      return ok({ taskId: task.id, versionId: current.id, status: "pending" }, 202);
    } catch {
      return fail("PIPELINE_INTERRUPTED", 503);
    }
  }));

  const relayout = keyed(schemas.taskRelayoutSchema);
  app.post("/api/tasks/:taskId/relayout", {
    ...relayout,
    schema: { ...relayout.schema, params: schemas.taskParamsSchema, response: { 202: envelope(schemas.taskRelayoutResultSchema) } },
  }, respondKeyed(async ({ params, body, idempotencyKey }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await suitePlanTask(params.taskId);
    if (!task) return fail("INVALID_SUITE_TASK", 404);
    if (task.imageType !== "detail" || (task.categoryCode && !["feature_benefit", "material_detail"].includes(task.categoryCode)))
      return fail("TASK_INVALID_SOURCE", 409);
    try {
      const { batch } = await createTaskBatch(task.suiteId, [task], "single", `relayout:${task.id}:${idempotencyKey}`, {
        redrawMode: "from_original", relayout: schemas.taskRelayoutSchema.parse(body),
      });
      return ok({ batchId: batch.id, taskId: task.id }, 202);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      return ["TASK_INVALID_SOURCE", "TASK_GENERATION_IN_PROGRESS", "TASK_IMAGE_PROVIDER_NOT_CONFIGURED"].includes(code)
        ? fail(code, 409) : fail("GENERATION_PERSIST_FAILED", 500);
    }
  }));

  const recomposite = input(schemas.taskRecompositeTextSchema);
  app.post("/api/tasks/:taskId/recomposite-text", {
    ...recomposite,
    schema: { ...recomposite.schema, params: schemas.taskParamsSchema, response: { 200: envelope(schemas.taskRecompositeResultSchema) } },
  }, respond(async ({ params, body }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await suitePlanTask(params.taskId);
    if (!task) return fail("INVALID_SUITE_TASK", 404);
    try {
      const version = await recompositeTaskText(deps, task, schemas.taskRecompositeTextSchema.parse(body));
      return ok({ version: taskVersionView(version) });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "INVALID_TASK_VERSION") return fail(code, 404);
      return ["TASK_VERSION_NOT_LAYERED", "TASK_GENERATION_IN_PROGRESS", "TASK_INVALID_SOURCE", "TASK_LAYERED_TEXT_INVALID"].includes(code)
        ? fail(code, 409) : fail("GENERATION_PERSIST_FAILED", 500);
    }
  }));

  const generateTask = respondKeyed(async ({ params, idempotencyKey, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await deps.taskRepository.getTask(params.taskId);
    if (!task || task.status === "archived") return fail("INVALID_SUITE_TASK", 404);
    const body = asRecord(requestBody, { allowArrays: true });
    const rawAdditionalPrompt = body.additionalPrompt;
    if (rawAdditionalPrompt !== undefined &&
      (typeof rawAdditionalPrompt !== "string" || rawAdditionalPrompt.length > ADDITIONAL_PROMPT_MAX_LENGTH)) {
      return fail("APLUS_INVALID_ADDITIONAL_PROMPT", 400);
    }
    const additionalPrompt = typeof rawAdditionalPrompt === "string" ? rawAdditionalPrompt.trim() : "";
    const preset = resolveSuiteRepairPreset(body.repairPreset);
    const redrawMode = body.redrawMode === "from_original" || body.redrawMode === "from_current" ? body.redrawMode : undefined;
    if ((redrawMode || preset) && task.originKind !== "suite_plan") return fail("INVALID_REQUEST_BODY", 400);
    const instructions = [preset?.promptDirective, additionalPrompt].filter(Boolean).join("\n");
    const promptSuffix = instructions ? `\n\n单卡人工补充：${instructions}` : "";
    try {
      const history = await deps.taskRepository.listTaskVersions(task.id);
      if (typeof body.editSourceVersionId === "string") {
        const version = history.versions.find(item => item.id === body.editSourceVersionId);
        if (!version) return fail("TASK_CURRENT_VERSION_NOT_FOUND", workspaceOwnerId() ? 404 : 409);
        if (redrawMode === "from_current" && !version.isCurrent) return fail("TASK_CURRENT_VERSION_NOT_FOUND", 409);
        if (!redrawMode) {
          const result = await createTaskBatch(task.suiteId, [task], "single", idempotencyKey, {
            editSource: { version, versions: history.versions, promptSuffix }, repairPreset: preset?.id,
          });
          return ok({ batchId: result.batch.id, status: result.batch.status }, result.duplicate ? 200 : 202);
        }
      }
      const singleTaskPrompt = typeof body.promptDraft === "string" ? body.promptDraft : undefined;
      const prompt = (singleTaskPrompt ?? task.promptDraft) + promptSuffix;
      const generationTask = prompt === task.promptDraft ? task
        : { ...task, promptDraft: prompt, promptSha256: createHash("sha256").update(prompt).digest("hex") };
      const currentVersion = history.versions.find((version) => version.isCurrent);
      const currentAttempt = history.attempts.find((attempt) => attempt.id === currentVersion?.attemptId);
      const sourceUnchanged = (currentAttempt?.contextSnapshot.sourceRevision ?? 0) === (task.sourceRevision ?? 0);
      const useCurrentVersionAsSource = redrawMode !== "from_original" && task.originKind !== "replica" &&
        task.originKind !== "aplus" && currentVersion && sourceUnchanged;
      if (redrawMode === "from_current" && !useCurrentVersionAsSource) return fail("TASK_CURRENT_VERSION_NOT_FOUND", 409);
      const result = await createTaskBatch(task.suiteId, [generationTask], "single", idempotencyKey, {
        currentVersionId: useCurrentVersionAsSource ? currentVersion.id : undefined,
        singleTaskPrompt, redrawMode, repairPreset: preset?.id,
      });
      return ok({ batchId: result.batch.id, status: result.batch.status }, result.duplicate ? 200 : 202);
    }
    catch (error) { return fail(error instanceof Error ? error.message : "TASK_INVALID_SOURCE", 409); }
  });
  for (const path of ["/api/suite-tasks/:taskId/generation", "/api/tasks/:taskId/generate"]) {
    app.post(path, keyed(schemas.taskGenerationSchema.nullish(), { additionalPrompt: "APLUS_INVALID_ADDITIONAL_PROMPT" }), generateTask);
  }

  app.post("/api/generation-attempts/:attemptId/retry", keyed(), respondKeyed(async ({ params, idempotencyKey }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    if (!hasValidUuids(params.attemptId)) return fail("INVALID_TASK_ATTEMPT", 404);
    const failed = await deps.taskRepository.getAttempt(params.attemptId);
    if (!failed) return fail("INVALID_TASK_ATTEMPT", 404);
    const slot = await deps.taskRepository.getSlot(failed.slotId); if (!slot) return fail("INVALID_TASK_BATCH", 404);
    const task = await deps.taskRepository.getTask(slot.taskId); if (!task || !await deps.repository.getSuite(task.suiteId)) return fail("INVALID_SUITE_TASK", 404);
    if (failed.status !== "failed") return fail("INVALID_TASK_ATTEMPT", 409);
    try { const result = await createTaskBatch(task.suiteId, [task], "retry", idempotencyKey, { failedAttempt: failed }); return ok({ batchId: result.batch.id, status: result.batch.status }, result.duplicate ? 200 : 202); }
    catch (error) { return fail(error instanceof Error ? error.message : "TASK_INVALID_SOURCE", 409); }
  }));

  app.get("/api/generation-batches/:batchId", respond(async ({ params }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    if (!hasValidUuids(params.batchId)) return fail("INVALID_TASK_BATCH", 404);
    const batch = await deps.taskRepository.getBatch(params.batchId);
    if (!batch || !await deps.repository.getSuite(batch.suiteId)) return fail("INVALID_TASK_BATCH", 404);
    const slots = (await deps.taskRepository.listSlots(batch.suiteId)).filter((slot) => slot.batchId === batch.id);
    const attempts = await Promise.all(slots.map(async (slot) => deps.taskRepository!.getAttempt((await deps.taskRepository!.listTaskVersions(slot.taskId)).attempts.find((attempt) => attempt.slotId === slot.id)?.id ?? ""))).then((items) => items.filter(Boolean));
    return ok({ batch, slots, attempts });
  }));

  app.get("/api/suite-tasks/:taskId/versions", respond(async ({ params }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const task = await deps.taskRepository.getTask(params.taskId); if (!task) return fail("INVALID_SUITE_TASK", 404);
    return ok(await deps.taskRepository.listTaskVersions(task.id));
  }));

  app.post("/api/suite-tasks/:taskId/versions/:versionId/select", input(schemas.versionSelectionSchema.nullish()), respond(async ({ params, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const selection = asRecord(requestBody, { allowArrays: true }).selection === "final" ? "final" : "current";
    const version = await deps.taskRepository.selectVersion(params.taskId, params.versionId, selection);
    if (version && selection === "final" && deps.libraryRepository) {
      await deps.libraryRepository.restoreResource(`task-version:${version.id}`);
    }
    return version ? ok(version) : fail("INVALID_TASK_VERSION", 404);
  }));

  for (const suffix of ["", "/delivery"]) {
    app.get("/api/suite-tasks/:taskId/versions/:versionId/preview" + suffix, respond(({ params }) => previewTaskVersion(params.taskId, params.versionId, Boolean(suffix))));
  }
}
