import { isUuid } from "@picagent/core/http/validators";
import { planSnapshotView, isStructurePlanV2 } from "@picagent/core/suite-views";
import { fail } from "@picagent/core/api-errors";
import { ok, asRecord } from "@picagent/core/api-response";
import { randomUUID } from "node:crypto";
import { materializeCategoryPlanItems } from "@picagent/core/suite-task-prompt";
import type { CategoryPromptRequest, PlanSnapshot } from "@picagent/core/types";
import {
  validPlanOutput,
  designerFactsText,
  normalizeStructureOutput,
  validateStructureOutput,
  planAttemptView,
  categoryRequestView,
  llmSource,
} from "@picagent/core/services/structure-plan";
import { observedPromptLoad } from "@picagent/core/services/prompt-load";
import type { FastifyInstance } from "fastify";
import { input, keyed, respondKeyed, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";

export function registerPlanRoutes(app: FastifyInstance, {
  deps, planGeneration,
  resolveVision,
  categoryPromptRepository,
  listCategoryRequestsForSnapshot,
  appendConfirmedSnapshot,
  categoryPlanInput,
  categoryAllocationsForSnapshot,
}: StudioServices) {
  app.get("/api/plan-attempts/:attemptId", respond(async ({ params }) => {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    if (!isUuid(params.attemptId)) return fail("INVALID_PLAN_ATTEMPT", 404);
    const attempt = await deps.planRepository.getAttempt(params.attemptId);
    if (!attempt || !await deps.repository.getSuite(attempt.suiteId)) return fail("INVALID_PLAN_ATTEMPT", 404);
    const snapshot = attempt.snapshotId ? await deps.planRepository.getSnapshot(attempt.snapshotId) : null;
    return ok(planAttemptView(attempt, snapshot));
  }));

  app.get("/api/suites/:suiteId/structure-plan", respond(async ({ params }) => {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const snapshot = await deps.planRepository.getLatestSnapshot(params.suiteId);
    const attempt = await deps.planRepository.getLatestAttempt(params.suiteId);
    return ok({ attempt: attempt ? planAttemptView(attempt, attempt.snapshotId === snapshot?.id ? snapshot : null) : null, snapshot: snapshot && snapshot.phase === "structure_plan" ? planSnapshotView(snapshot) : null });
  }));

  app.post("/api/suites/:suiteId/structure-plan", keyed(schemas.structurePlanSchema), respondKeyed(async ({ params, idempotencyKey, body: requestBody }) => {
    return planGeneration.structure({ suiteId: params.suiteId }, idempotencyKey, requestBody);
  }));

  app.post("/api/suites/:suiteId/structure-plan/confirm", input(schemas.structureReviewSchema.nullish(), "STRUCTURE_PLAN_INVALID"), respond(async ({ params, body: requestBody }) => {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const latest = await deps.planRepository.getLatestSnapshot(params.suiteId);
    if (!latest || latest.phase !== "structure_plan" || latest.schemaVersion !== "suite-structure-plan-v2" || !isStructurePlanV2(latest.structure)) return fail("INVALID_PLAN_SNAPSHOT", 409);
    // Confirmation is terminal for a snapshot. Repeated clicks must reuse the
    // already-confirmed immutable snapshot instead of inserting its plan items again.
    if (latest.confirmationStatus === "confirmed") return ok(planSnapshotView(latest));
    const body = asRecord(requestBody, { allowArrays: true });
    const requestedStructure = asRecord(body.structure);
    const structure = {
      ...latest.structure,
      ...requestedStructure,
      categoryAllocations: Array.isArray(requestedStructure.categoryAllocations) ? requestedStructure.categoryAllocations : latest.structure.categoryAllocations,
      globalStyleCard: requestedStructure.globalStyleCard && typeof requestedStructure.globalStyleCard === "object" && !Array.isArray(requestedStructure.globalStyleCard) ? requestedStructure.globalStyleCard as Record<string, unknown> : latest.structure.globalStyleCard,
    };
    const candidate = normalizeStructureOutput({ ...structure, schemaVersion: "suite-structure-plan-v2" });
    if (!candidate) return fail("STRUCTURE_PLAN_INVALID", 409);
    const allocations = candidate.categoryAllocations;
    const selectedCategories = allocations.map((value) => value.category);
    const categoryRequirements = Object.fromEntries(allocations.map((value) => [value.category, value.requirement]));
    const supplementRef = designerFactsText(latest.dynamicInput) ? ["human_supplement"] : [];
    const validationError = validateStructureOutput(candidate, { ...latest.dynamicInput, selected_detail_categories: selectedCategories, category_requirements: categoryRequirements }, latest.inputImageIds, [...latest.chunks.map((chunk) => chunk.sourceChunkId), ...supplementRef]);
    if (validationError) return fail("STRUCTURE_PLAN_INVALID", 409);
    if (candidate.status !== "READY_FOR_REVIEW" ||
      (candidate.mainAllocation.count > 0 && candidate.mainAllocation.missingFacts.length > 0) ||
      candidate.categoryAllocations.some((row) => row.count > 0 && row.missingFacts.length > 0)) return fail("STRUCTURE_PLAN_NEEDS_INPUT", 409);
    // A review may change allocations and the style prefix, never the resolved rule or batch palette.
    const { schemaVersion: _schemaVersion, ...confirmedStructure } = candidate;
    const { detectedDomain, domainCode, domainRuleVersionId, styleSpec, stylePalette } = latest.structure;
    Object.assign(confirmedStructure, { detectedDomain, domainCode, domainRuleVersionId, styleSpec, stylePalette });
    const next: PlanSnapshot = { ...latest, id: randomUUID(), revisionNumber: latest.revisionNumber + 1, revisionKind: "human", parentSnapshotId: latest.id, confirmationStatus: "confirmed", confirmationMode: "human", confirmedAt: new Date().toISOString(), structure: confirmedStructure, createdAt: new Date().toISOString() };
    return ok(planSnapshotView(await appendConfirmedSnapshot(next)));
  }));

  app.get("/api/category-prompt-requests/:requestId", respond(async ({ params }) => {
    if (!isUuid(params.requestId)) return fail("INVALID_CATEGORY_PROMPT_REQUEST", 404);
    const request = await categoryPromptRepository.getRequest(params.requestId);
    return request && await deps.repository.getSuite(request.suiteId) ? ok(categoryRequestView(request)) : fail("INVALID_CATEGORY_PROMPT_REQUEST", 404);
  }));

  const listCategories = respond(async ({ params }) => {
    const suiteId = params.suiteId;
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const snapshot = await deps.planRepository.getLatestSnapshot(suiteId);
    if (!snapshot || snapshot.phase !== "structure_plan" || snapshot.confirmationStatus !== "confirmed") return ok({ planSnapshotId: snapshot?.id ?? null, status: "not_ready", requests: [] });
    const requests = await listCategoryRequestsForSnapshot(snapshot);
    const expectedRequestCount = categoryAllocationsForSnapshot(snapshot).length;
    const current = [...new Map(requests.map((request) => [request.categoryCode, request])).values()];
    const status = !current.length ? "pending"
      : current.length < expectedRequestCount || current.some((request) => request.status === "running") ? "running"
        : current.some((request) => request.status === "failed") ? "partial" : "succeeded";
    return ok({ planSnapshotId: snapshot.id, status, expectedRequestCount, requests: requests.map(categoryRequestView) });
  });

  const generateCategories = respondKeyed(async ({ params, idempotencyKey, body: requestBody }) => {
    return planGeneration.categories({ suiteId: params.suiteId }, idempotencyKey, requestBody);
  });

  const retryCategory = respond(async ({ params, idempotencyKey, body: requestBody }) => {
    const llmClient = await resolveVision();
    if (!deps.planRepository || !deps.promptRepository || !llmClient) return fail("CATEGORY_PROMPT_LLM_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const snapshot = await deps.planRepository.getLatestSnapshot(suite.id);
    if (!snapshot || snapshot.confirmationStatus !== "confirmed" || snapshot.phase !== "structure_plan" || !snapshot.structure) return fail("CATEGORY_PROMPT_NOT_CONFIRMED", 409);
    const categoryRequests = await categoryPromptRepository.listRequests(snapshot.id);
    const previous = categoryRequests.find((request) => request.id === params.category) ?? categoryRequests.filter((request) => request.categoryCode === params.category).at(-1);
    if (!previous || previous.status !== "failed") return fail("INVALID_CATEGORY_PROMPT_REQUEST", 404);
    const body = asRecord(requestBody);
    const templateVersionId = typeof body.templateVersionId === "string" ? body.templateVersionId : previous.templateVersionId;
    const template = await observedPromptLoad(deps.promptRepository, templateVersionId, "category_prompt");
    if (!template) return fail("CATEGORY_PROMPT_TEMPLATE_NOT_FOUND", 404);
    const platformValue = typeof snapshot.dynamicInput.platform === "string" ? snapshot.dynamicInput.platform.trim() : "";
    const platformProfile = platformValue && deps.platformRepository ? await deps.platformRepository.find(platformValue) : null;
    if (platformValue && deps.platformRepository && !platformProfile) return fail("PLATFORM_NOT_FOUND");
    const allocation = previous.categoryCode === "main" && isStructurePlanV2(snapshot.structure)
      ? snapshot.structure.mainAllocation as unknown as Record<string, unknown>
      : snapshot.structure.categoryAllocations.map((item) => item as Record<string, unknown>).find((item) => String(item.category) === previous.categoryCode) ?? null;
    const dynamicInput: Record<string, unknown> = categoryPlanInput(snapshot, previous.categoryCode, previous.requestedCount, allocation, template);
    const frozenLayouts = previous.dynamicInput.selling_point_layouts;
    if (typeof frozenLayouts === "string") {
      if (!template.inputSchema.some(field => field.key === "selling_point_layouts")) {
        return fail("CATEGORY_TEMPLATE_LAYOUTS_UNSUPPORTED", 409);
      }
      dynamicInput.selling_point_layouts = frozenLayouts;
    }
    const retryRequest: CategoryPromptRequest = { ...previous, id: randomUUID(), status: "running", idempotencyKey: `${idempotencyKey}:${snapshot.id}:${previous.categoryCode}:retry`, retryOfRequestId: previous.id, provider: llmSource(llmClient), templateVersionId: template.templateVersionId, dynamicInput, requestSummary: { ...previous.requestSummary, retryOfRequestId: previous.id }, responseSummary: null, items: [], errorCode: null, errorMessage: null, createdAt: new Date().toISOString(), completedAt: null };
    const reservation = await categoryPromptRepository.beginRequest(retryRequest);
    if (reservation.duplicate) return ok(categoryRequestView(reservation.request), reservation.request.status === "running" ? 202 : 200);
    await planGeneration.enqueueCategories([retryRequest]);
    return ok(categoryRequestView(retryRequest), 202);
  });

  for (const categoryPath of ["/api/suites/:suiteId/category-prompts", "/api/suites/:suiteId/plan/category-prompts"]) {
    app.get(categoryPath, listCategories);
    app.post(categoryPath, keyed(schemas.planSnapshotSchema.nullish()), generateCategories);
    app.post(categoryPath + "/:category/retry", keyed(schemas.planSnapshotSchema.nullish()), retryCategory);
  }

  app.get("/api/suites/:suiteId/plan", respond(async ({ params }) => {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const [attempt, snapshot] = await Promise.all([deps.planRepository.getLatestAttempt(params.suiteId), deps.planRepository.getLatestSnapshot(params.suiteId)]);
    return ok({ attempt: attempt ? planAttemptView(attempt, attempt.snapshotId === snapshot?.id ? snapshot : null) : null, snapshot: snapshot ? planSnapshotView(snapshot) : null });
  }));

  app.post("/api/suites/:suiteId/plan", respond(() => fail("LEGACY_ENDPOINT_GONE", 410)));

  app.patch("/api/suites/:suiteId/plan", input(schemas.planEditSchema, "LLM_OUTPUT_SCHEMA_INVALID"), respond(async ({ params, body: requestBody }) => {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const latest = await deps.planRepository.getLatestSnapshot(params.suiteId);
    if (!latest) return fail("INVALID_PLAN_SNAPSHOT", 404);
    const body = asRecord(requestBody, { allowArrays: true });
    if (!Array.isArray(body.items) || !validPlanOutput({ schemaVersion: "suite-plan-v1", items: body.items }, { items: { properties: { imageType: {} } } })) return fail("LLM_OUTPUT_SCHEMA_INVALID");
    const items = body.items as Array<{ imageType?: "main" | "detail"; title: string; purpose: string; prompt: string }>;
    const snapshot: PlanSnapshot = { ...latest, id: randomUUID(), revisionNumber: latest.revisionNumber + 1, revisionKind: "human", parentSnapshotId: latest.id, items: items.map((item, index) => ({ id: randomUUID(), ordinal: index + 1, imageType: item.imageType ?? "main", title: item.title, purpose: item.purpose, prompt: item.prompt })), createdAt: new Date().toISOString() };
    return ok(planSnapshotView(await deps.planRepository.appendRevision(snapshot)));
  }));

  app.post("/api/suites/:suiteId/start-creation-check", respond(async ({ params }) => {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const [images, snapshot] = await Promise.all([deps.repository.getInputImages(params.suiteId), deps.planRepository.getLatestSnapshot(params.suiteId)]);
    if (!images.length) return fail("INVALID_INPUT_IMAGE");
    if (!snapshot) return fail("INVALID_PLAN_SNAPSHOT");
    if (snapshot.phase === "structure_plan" && snapshot.confirmationStatus === "confirmed") {
      const items = materializeCategoryPlanItems(snapshot, await listCategoryRequestsForSnapshot(snapshot));
      if (!items) return fail("CATEGORY_PROMPTS_NOT_READY", 409);
      return ok({ ready: true, planSnapshotId: snapshot.id, itemCount: items.length });
    }
    if (!snapshot.items.length) return fail("INVALID_PLAN_SNAPSHOT");
    return ok({ ready: true, planSnapshotId: snapshot.id, itemCount: snapshot.items.length });
  }));
}
