import { randomUUID } from "node:crypto";
import { requiresPureWhiteMainImage } from "@picagent/shared/platform-main-background";
import { SUITE_IMAGE_LIMITS, textOverlayMode } from "@picagent/shared/suite-categories";
import { workspaceOwnerId } from "../auth/request-actor.js";
import { isUuid } from "../http/validators.js";
import { isStructurePlanV2 } from "../suite-views.js";
import { fail, errorMessages } from "../api-errors.js";
import { ok, asRecord } from "../api-response.js";
import { freezeSuiteVisuals, suiteVisualSnapshot } from "./suite-domain-rules.js";
import { validateDynamicInput } from "../prompt-library.js";
import { applyTextOverlay, materializeCategoryPlanItems } from "../suite-task-prompt.js";
import { isTransientError } from "../queue/runtime.js";
import { studioJob, submit, type StudioJobs } from "../queue/studio-jobs.js";
import type { StudioDependencies } from "../app-dependencies.js";
import type { CategoryPromptLlmInput, CategoryPromptRequest, CategoryPromptRepository, PlanAttempt, PlanVisionImage, PlanSnapshot, LlmClient } from "../types.js";
import {
  createPlanServices, summarizeOutput, designerFactsText, normalizeStructureOutput, validateStructureOutput, enforceHeroFirstAllocations,
  prioritizeHeroFirstReferenceIds, sanitizeProductTopology, savedSellingPointLayoutIds,
  parseCategoryGroups, normalizeCategoryPromptOutput, llmSource, platformForPlanning, samePlanItems,
} from "./structure-plan.js";

export function createPlanGeneration(deps: StudioDependencies, jobs: StudioJobs, categoryPromptRepository: CategoryPromptRepository,
  resolveVision: (selection?: { channelId: string; modelId: string }) => Promise<LlmClient | undefined>, planning: ReturnType<typeof createPlanServices>) {
  const { categoryAllocationsForSnapshot, categoryPlanInput, loadCategoryVisionImages, resolveCategorySourceSnapshot,
    listCategoryRequestsForSnapshot, appendMaterializedSnapshot } = planning;

  // Suite stages are already running on llm-plan. Standalone HTTP submissions
  // only reserve their records and dispatch the same operation by ID.
  async function structure(params: { suiteId: string }, idempotencyKey: string, requestBody: unknown, last?: boolean) {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    if (!deps.promptRepository) return fail("PROMPT_REPOSITORY_NOT_CONFIGURED", 503);
    const llmClient = await resolveVision();
    if (!llmClient) return fail("LLM_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const body = asRecord(requestBody);
    const templateVersionId = typeof body.templateVersionId === "string" ? body.templateVersionId : "";
    const template = await deps.promptRepository.getPublishedVersion(templateVersionId, "structure_plan");
    if (!template) return fail("PLAN_TEMPLATE_NOT_FOUND", 404);
    const dynamicInput = { ...asRecord(body.dynamicInput) };
    if (Array.isArray(dynamicInput.selected_detail_categories))
      dynamicInput.selected_detail_categories = JSON.stringify(dynamicInput.selected_detail_categories);
    if (dynamicInput.category_requirements && typeof dynamicInput.category_requirements === "object")
      dynamicInput.category_requirements = JSON.stringify(dynamicInput.category_requirements);
    const validated = validateDynamicInput(template.inputSchema, dynamicInput);
    if (!validated.ok) return fail("PROMPT_INPUT_INVALID", 400, validated.message);
    if (validated.value.category_groups) {
      const groups = parseCategoryGroups(validated.value.category_groups);
      const min = Number(validated.value.detail_image_count_min);
      const max = Number(validated.value.detail_image_count_max);
      if (!groups || groups.main.count !== Number(validated.value.main_image_count) || !Number.isInteger(min) || !Number.isInteger(max) || min < SUITE_IMAGE_LIMITS.detail.min || min > max || max > SUITE_IMAGE_LIMITS.detail.max) return fail("PROMPT_INPUT_INVALID", 400, "分组数量配置无效");
      const categories = Object.values(groups).flatMap((group) => group.categories.filter((code) => code !== "main"));
      validated.value.selected_detail_categories = JSON.stringify(categories);
      validated.value.category_requirements = JSON.stringify(Object.fromEntries(categories.map((code) => [code, "optional"])));
    }
    const platformValue = typeof validated.value.platform === "string" ? validated.value.platform.trim() : "";
    const platformProfile = platformValue && deps.platformRepository ? await deps.platformRepository.find(platformValue) : null;
    if (platformValue && deps.platformRepository && !platformProfile) return fail("PLATFORM_NOT_FOUND");
    if (Number(validated.value.main_image_count) === 0 &&
        (requiresPureWhiteMainImage(platformProfile) || validated.value.main_image_background === "pure_white_required")) {
      return fail("PROMPT_INPUT_INVALID", 400, "该平台须至少生成一张白底主图。");
    }
    const humanInput = asRecord(body.humanInput);
    const refs = Array.isArray(body.selectedChunks) ? body.selectedChunks.flatMap((item) => item && typeof item === "object" && typeof (item as Record<string, unknown>).id === "string" && typeof (item as Record<string, unknown>).version === "string" ? [{ id: (item as { id: string }).id, version: (item as { version: string }).version }] : []) : [];
    const chunks = refs.length ? await deps.ragClient?.getByIds(refs) : [];
    if (!chunks) return fail("RAG_NOT_CONFIGURED", 503);
    for (const ref of refs) { const chunk = chunks.find((item) => item.id === ref.id); if (!chunk || !chunk.published) return fail("RAG_CHUNK_NOT_FOUND", 409); if (chunk.version !== ref.version) return fail("RAG_CHUNK_VERSION_DRIFT", 409); }
    const images = await deps.repository.getInputImages(suite.id);
    if (images.length < 1 || images.length > 6) return fail("INVALID_INPUT_IMAGE");
    const useOriginalImages = body.useOriginalImages === true;
    const baseVersionIds: string[] = [];
    for (const image of images) {
      const base = !useOriginalImages && image.currentBaseVersionId
        ? await deps.repository.getBaseImageVersion(suite.id, image.id, image.currentBaseVersionId)
        : null;
      const source = await deps.storage.get(base?.objectKey ?? image.originalObjectKey);
      if (!source) return fail("PLAN_INPUT_IMAGE_NOT_FOUND", 409);
      if (base) baseVersionIds.push(base.id);
    }
    const createdAt = new Date().toISOString();
    const attempt: PlanAttempt = { id: randomUUID(), suiteId: suite.id, idempotencyKey, status: "running", templateVersionId, dynamicInput: validated.value, humanInput, selectedChunks: refs, inputImageIds: images.map((item) => item.id), baseVersionIds, provider: llmSource(llmClient), errorCode: null, errorMessage: null, outputSummary: null, snapshotId: null, createdAt, completedAt: null };
    const reservation = await deps.planRepository.beginAttempt(attempt);
    if (reservation.duplicate && (last === undefined || reservation.attempt.status !== "running")) return ok({ attemptId: reservation.attempt.id, status: reservation.attempt.status }, reservation.attempt.status === "running" ? 202 : 200);
    if (last !== undefined) {
      await executeStructure(reservation.attempt, useOriginalImages, last);
    } else {
      try {
        await submit(jobs.queue, studioJob("llm-plan", "structure-plan", attempt.id, suite.id, useOriginalImages ? "original" : "auto"));
      } catch (error) {
        await deps.planRepository.failAttempt(attempt.id, "GENERATION_INTERRUPTED", "规划任务入队失败");
        throw error;
      }
    }
    return ok({ attemptId: reservation.attempt.id, status: "running" }, 202);
  }

  jobs.register("structure-plan", async ({ jobId, suiteId, versionId }, { last }) => {
    if (!jobId || !suiteId || !await deps.repository.getSuite(suiteId)) throw new Error("INVALID_SUITE_ID");
    const attempt = await deps.planRepository?.getAttempt(jobId);
    if (attempt?.status === "running" && attempt.suiteId === suiteId) await executeStructure(attempt, versionId === "original", last);
  });

  async function executeStructure(attempt: PlanAttempt, originalsRequested: boolean, last: boolean) {
    // A retry can enter structure_planning after base_refining. The reserved input wins.
    const useOriginalImages = originalsRequested && attempt.baseVersionIds.length === 0;
    const { templateVersionId, humanInput, suiteId } = attempt;
    const { dynamicInput, provider } = attempt;
    try {
      const llmClient = await resolveVision(provider.channel ? { channelId: provider.channel.channelId, modelId: provider.model } : undefined);
      const template = await deps.promptRepository?.getVersion(templateVersionId);
      if (!llmClient || template?.stage !== "structure_plan") throw new Error("PLAN_TEMPLATE_NOT_FOUND");
      const platform = String(attempt.dynamicInput.platform ?? "");
      const platformProfile = platform && deps.platformRepository ? await deps.platformRepository.find(platform) : null;
      const chunks = attempt.selectedChunks.length ? await deps.ragClient?.getByIds(attempt.selectedChunks) : [];
      if (!chunks || attempt.selectedChunks.some(ref => !chunks.some(c => c.id === ref.id && c.version === ref.version && c.published)))
        throw new Error("RAG_CHUNK_VERSION_DRIFT");
      const images = await deps.repository.getInputImages(suiteId);
      const visionImages: PlanVisionImage[] = [];
      for (const id of attempt.inputImageIds) {
        const image = images.find(item => item.id === id);
        const base = attempt.baseVersionIds.length
          ? (await deps.repository.listBaseImageVersions(suiteId, id)).find(item => attempt.baseVersionIds.includes(item.id)) : null;
        const key = base?.objectKey ?? image?.originalObjectKey;
        const source = key && await deps.storage.get(key);
        if (!source) throw new Error("PLAN_INPUT_IMAGE_NOT_FOUND");
        visionImages.push({ id, sourceKind: base ? "base" : "original", sourceVersionId: base?.id ?? null,
          mimeType: source.contentType, bytes: source.bytes });
      }
      const raw = await llmClient.generatePlan({ requestId: attempt.id, templateVersionId, templateBody: template.body, userPromptTemplate: template.userPromptTemplate, dynamicInput, humanInput, chunks, inputImageIds: attempt.inputImageIds, baseVersionIds: attempt.baseVersionIds, visionImages, platformProfile: platformForPlanning(platformProfile, useOriginalImages ? dynamicInput.main_image_background : undefined) });
      const output = normalizeStructureOutput(raw);
      if (!output) { await deps.planRepository!.failAttempt(attempt.id, "LLM_OUTPUT_SCHEMA_INVALID", errorMessages.LLM_OUTPUT_SCHEMA_INVALID, summarizeOutput(raw)); return; }
      const supplementRef = designerFactsText(dynamicInput) ? ["human_supplement"] : [];
      let validationError: string | null = null; try { validationError = validateStructureOutput(output, { ...dynamicInput, selected_detail_categories: JSON.parse(String(dynamicInput.selected_detail_categories)), category_requirements: JSON.parse(String(dynamicInput.category_requirements)) }, attempt.inputImageIds, [...chunks.map((chunk) => chunk.id), ...supplementRef]); } catch { validationError = "input_json"; }
      if (validationError) { await deps.planRepository!.failAttempt(attempt.id, "STRUCTURE_PLAN_INVALID", errorMessages.STRUCTURE_PLAN_INVALID, summarizeOutput(raw, { validationError })); return; }
      const latest = await deps.planRepository!.getLatestSnapshot(suiteId);
      const { schemaVersion, ...draft } = output;
      const { structure, domainVisualRules } = await freezeSuiteVisuals(
        deps.promptRepository!, enforceHeroFirstAllocations(draft, attempt.inputImageIds), dynamicInput, humanInput,
      );
      const snapshot: PlanSnapshot = { id: randomUUID(), suiteId, revisionNumber: (latest?.revisionNumber ?? 0) + 1, revisionKind: "llm", parentSnapshotId: latest?.id ?? null, templateVersionId, dynamicInput, humanInput, chunks: chunks.map((chunk) => ({ sourceChunkId: chunk.id, sourceVersion: chunk.version, title: chunk.title, content: chunk.content, fieldValues: chunk.fieldValues, sourceKind: chunk.sourceKind, sourceAssetPaths: chunk.sourceAssetPaths, contentSha256: chunk.contentSha256 })), inputImageIds: attempt.inputImageIds, baseVersionIds: attempt.baseVersionIds, provider: attempt.provider, requestSummary: { phase: "structure_plan", templateVersionId, ...(domainVisualRules && { domainVisualRules }), ...(useOriginalImages && { useOriginalImages }) }, rawOutputSummary: summarizeOutput(raw), schemaVersion, items: [], phase: "structure_plan", confirmationStatus: "draft", confirmationMode: "human", confirmedAt: null, structure, createdAt: new Date().toISOString() };
      await deps.planRepository!.completeAttempt(attempt.id, snapshot);
    } catch (error) {
      if (!last && isTransientError(error)) throw error;
      const code = error instanceof Error && ["LLM_TIMEOUT", "PLAN_INPUT_IMAGE_NOT_FOUND", "RAG_CHUNK_VERSION_DRIFT", "PLAN_TEMPLATE_NOT_FOUND"].includes(error.message)
        ? error.message : "LLM_PROVIDER_FAILED";
      await deps.planRepository!.failAttempt(attempt.id, code, errorMessages[code]);
    }
  }

  async function categories(params: { suiteId: string }, idempotencyKey: string, requestBody: unknown, last?: boolean) {
    if (!deps.planRepository) return fail("PLAN_REPOSITORY_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const body = asRecord(requestBody);
    const snapshotId = body.planSnapshotId;
    if (snapshotId !== undefined && !isUuid(snapshotId)) return fail("CATEGORY_PROMPT_NOT_CONFIRMED", workspaceOwnerId() ? 404 : 409);
    const requestedSnapshot = snapshotId ? await deps.planRepository.getSnapshot(snapshotId) : await deps.planRepository.getLatestSnapshot(suite.id);
    if (!requestedSnapshot || requestedSnapshot.suiteId !== suite.id) {
      return fail("CATEGORY_PROMPT_NOT_CONFIRMED", snapshotId && workspaceOwnerId() ? 404 : 409);
    }
    const snapshot = await resolveCategorySourceSnapshot(requestedSnapshot);
    if (!snapshot || snapshot.suiteId !== suite.id || snapshot.phase !== "structure_plan" || snapshot.confirmationStatus !== "confirmed" || !isStructurePlanV2(snapshot.structure) || snapshot.structure.status !== "READY_FOR_REVIEW") return fail("CATEGORY_PROMPT_NOT_CONFIRMED", 409);
    if (!deps.promptRepository) return fail("PROMPT_REPOSITORY_NOT_CONFIGURED", 503);
    const llmClient = await resolveVision();
    if (!llmClient) return fail("CATEGORY_PROMPT_LLM_NOT_CONFIGURED", 503);
    const allocations = categoryAllocationsForSnapshot(snapshot);
    if (!allocations.length) return fail("STRUCTURE_PLAN_INVALID", 409);
    const templateVersionId = typeof body.templateVersionId === "string" ? body.templateVersionId : "";
    let template = templateVersionId ? await deps.promptRepository.getPublishedVersion(templateVersionId, "category_prompt") : null;
    if (!template) {
      const [published] = await deps.promptRepository.listPublished("category_prompt");
      template = published ? await deps.promptRepository.getPublishedVersion(published.templateVersionId, "category_prompt") : null;
    }
    if (!template) return fail("CATEGORY_PROMPT_TEMPLATE_NOT_FOUND", 404);
    const selectedLayouts = savedSellingPointLayoutIds(snapshot);
    if (Array.isArray(selectedLayouts) && selectedLayouts.length && !template.inputSchema.some(field => field.key === "selling_point_layouts")) {
      return fail("CATEGORY_TEMPLATE_LAYOUTS_UNSUPPORTED", 409);
    }
    const humanInput = snapshot.humanInput;
    const platformValue = typeof snapshot.dynamicInput.platform === "string" ? snapshot.dynamicInput.platform.trim() : "";
    const platformProfile = platformValue && deps.platformRepository ? await deps.platformRepository.find(platformValue) : null;
    if (platformValue && deps.platformRepository && !platformProfile) return fail("PLATFORM_NOT_FOUND");
    const requests: CategoryPromptRequest[] = [];
    const groupId = randomUUID();
    for (const entry of allocations) {
      const dynamicInput = categoryPlanInput(snapshot, entry.categoryCode, entry.requestedCount, entry.allocation, template);
      const approvedFactRefs = entry.allocation && Array.isArray(entry.allocation.factRefs) ? entry.allocation.factRefs.map(String) : [];
      const requestKey = `${idempotencyKey}:${snapshot.id}:${entry.categoryCode}`;
      const request: CategoryPromptRequest = {
        id: requests.length ? randomUUID() : groupId, suiteId: suite.id, planSnapshotId: snapshot.id, categoryCode: entry.categoryCode, requestedCount: entry.requestedCount, status: "running", idempotencyKey: requestKey, retryOfRequestId: null,
        templateVersionId: template.templateVersionId, dynamicInput, humanInput, approvedFactRefs, inputImageIds: snapshot.inputImageIds, baseVersionIds: snapshot.baseVersionIds,
        provider: llmSource(llmClient), requestSummary: { groupId, phase: "category_prompt", ...suiteVisualSnapshot(snapshot.structure), categoryCode: entry.categoryCode, requestedCount: entry.requestedCount, planSnapshotId: snapshot.id, templateVersionId: template.templateVersionId }, responseSummary: null, items: [], errorCode: null, errorMessage: null, createdAt: new Date().toISOString(), completedAt: null,
      };
      const reservation = await categoryPromptRepository.beginRequest(request);
      if (!reservation.duplicate || last !== undefined) requests.push(reservation.request);
    }
    if (last !== undefined) {
      await executeCategories(requests, last);
    } else if (requests.length) await enqueueCategories(requests);
    return ok({ planSnapshotId: snapshot.id, status: "running", categories: allocations.map((entry) => ({ categoryCode: entry.categoryCode, requestedCount: entry.requestedCount })) }, 202);
  }

  async function enqueueCategories(requests: CategoryPromptRequest[]) {
    const [first] = requests;
    try {
      await submit(jobs.queue, studioJob("llm-plan", "category-prompts", first.id, first.suiteId));
    } catch (error) {
      for (const request of requests) if (request.status === "running")
        await categoryPromptRepository.failRequest(request.id, "GENERATION_INTERRUPTED", "类别提示词任务入队失败");
      throw error;
    }
  }

  jobs.register("category-prompts", async ({ jobId, suiteId }, { last }) => {
    if (!jobId || !suiteId || !await deps.repository.getSuite(suiteId)) throw new Error("INVALID_SUITE_ID");
    const first = await categoryPromptRepository.getRequest(jobId);
    if (!first || first.suiteId !== suiteId) throw new Error("INVALID_CATEGORY_PROMPT_REQUEST");
    const requests = first.retryOfRequestId ? [first] : (await categoryPromptRepository.listRequests(first.planSnapshotId))
      .filter(request => !request.retryOfRequestId && request.requestSummary.groupId === first.requestSummary.groupId);
    await executeCategories(requests, last);
  });

  async function executeCategories(requests: CategoryPromptRequest[], last: boolean) {
    const pending = requests.filter(request => request.status === "running");
    // Only the two executing requests count as active. Drain both lanes before
    // retrying the queue job so an in-flight sibling is never replayed.
    const errors: unknown[] = [];
    async function consume() {
      for (let request; (request = pending.shift());) {
        try {
          await categoryPromptRepository.setRequestActive(request.id, true);
          await executeCategory(request, last);
        } catch (error) {
          errors.push(error);
          await categoryPromptRepository.setRequestActive(request.id, false).catch(() => undefined);
        }
      }
    }
    await Promise.all([consume(), consume()]);
    if (errors.length) throw errors[0];
  }

  async function executeCategory(request: CategoryPromptRequest, last: boolean) {
    const { approvedFactRefs, humanInput, dynamicInput } = request;
    const { suiteId } = request;
    try {
      const snapshot = await deps.planRepository?.getSnapshot(request.planSnapshotId);
      if (!snapshot || snapshot.suiteId !== suiteId) throw new Error("INVALID_PLAN_SNAPSHOT");
      const entry = categoryAllocationsForSnapshot(snapshot).find(e => e.categoryCode === request.categoryCode);
      const template = await deps.promptRepository?.getVersion(request.templateVersionId);
      const { provider } = request;
      const llmClient = await resolveVision(provider.channel ? { channelId: provider.channel.channelId, modelId: provider.model } : undefined);
      if (!entry || template?.stage !== "category_prompt" || !llmClient) throw new Error("CATEGORY_PROMPT_LLM_NOT_CONFIGURED");
      const platform = String(snapshot.dynamicInput.platform ?? "");
      const platformProfile = platform && deps.platformRepository ? await deps.platformRepository.find(platform) : null;
      const chunks = snapshot.chunks.filter((chunk) => approvedFactRefs.includes(chunk.sourceChunkId)).map((chunk) => ({ id: chunk.sourceChunkId, version: chunk.sourceVersion, title: chunk.title, summary: chunk.title, content: chunk.content, fieldValues: chunk.fieldValues, sourceKind: chunk.sourceKind, sourceAssetPaths: chunk.sourceAssetPaths, contentSha256: chunk.contentSha256, published: true }));
      const visionImages = await loadCategoryVisionImages(suiteId, snapshot, entry.allocation);
      const llmInput: CategoryPromptLlmInput = { requestId: request.id, templateVersionId: template.templateVersionId, templateBody: template.body, userPromptTemplate: template.userPromptTemplate, dynamicInput, humanInput, chunks, inputImageIds: visionImages.map((image) => image.id), baseVersionIds: snapshot.baseVersionIds, visionImages, platformProfile: platformForPlanning(platformProfile, snapshot.requestSummary.useOriginalImages === true ? snapshot.dynamicInput.main_image_background : undefined), categoryCode: entry.categoryCode, requestedCount: entry.requestedCount, approvedFactRefs };
      if (!llmClient.generateCategoryPrompt) throw new Error("CATEGORY_PROMPT_LLM_NOT_CONFIGURED");
      const raw = await llmClient.generateCategoryPrompt(llmInput);
      const output = normalizeCategoryPromptOutput(raw);
      const summary = summarizeOutput(raw);
      if (!output || output.category !== entry.categoryCode) { await categoryPromptRepository.failRequest(request.id, "CATEGORY_PROMPT_INVALID", errorMessages.CATEGORY_PROMPT_INVALID, summary); return; }
      if (output.items.length !== entry.requestedCount) { await categoryPromptRepository.failRequest(request.id, "CATEGORY_PROMPT_COUNT_MISMATCH", errorMessages.CATEGORY_PROMPT_COUNT_MISMATCH, summary); return; }
      const allowedReferenceImageIds = entry.allocation && Array.isArray(entry.allocation.sourceImageIds) ? entry.allocation.sourceImageIds.map(String) : snapshot.inputImageIds;
      const stableIds = new Set<string>();
      const invalid = output.items.some((item) => stableIds.has(item.stableId) || (stableIds.add(item.stableId), item.category !== entry.categoryCode || item.referenceImageIds.some((id) => !allowedReferenceImageIds.includes(id)) || item.factRefs.some((ref) => !approvedFactRefs.includes(ref))));
      if (invalid) { await categoryPromptRepository.failRequest(request.id, "CATEGORY_PROMPT_INVALID", errorMessages.CATEGORY_PROMPT_INVALID, summary); return; }
      if (isStructurePlanV2(snapshot.structure) && snapshot.structure.productTopology) {
        const topology = sanitizeProductTopology(snapshot.structure.productTopology, snapshot.inputImageIds);
        for (const item of output.items) {
          item.referenceImageIds = prioritizeHeroFirstReferenceIds(item.category, item.referenceImageIds, topology, allowedReferenceImageIds);
        }
      }
      // Read the exact assignment sent with this request, including on a delayed retry.
      if (typeof dynamicInput.selling_point_layouts === "string") {
        let layouts: unknown;
        try { layouts = JSON.parse(dynamicInput.selling_point_layouts); } catch { layouts = null; }
        if (Array.isArray(layouts)) {
          for (const [index, item] of output.items.entries()) {
            const layout = asRecord(layouts[index]);
            if (typeof layout.id === "string" && layout.id.trim()) {
              item.sellingPointLayoutId = layout.id.trim();
              item.sellingPointLayoutVersion = typeof layout.version === "number" && Number.isInteger(layout.version) && layout.version > 0 ? layout.version : 1;
            }
          }
        }
      }
      const mode = textOverlayMode(dynamicInput.text_overlay_mode);
      await categoryPromptRepository.completeRequest(request.id, output.items.map(item => applyTextOverlay(item, mode)), summary);
    } catch (error) {
      if (!last && isTransientError(error)) throw error;
      const code = error instanceof Error && error.message === "CATEGORY_PROMPT_LLM_NOT_CONFIGURED" ? "CATEGORY_PROMPT_LLM_NOT_CONFIGURED" : error instanceof Error && error.message === "LLM_TIMEOUT" ? "LLM_TIMEOUT" : error instanceof Error && error.message === "PLAN_INPUT_IMAGE_NOT_FOUND" ? "PLAN_INPUT_IMAGE_NOT_FOUND" : "CATEGORY_PROMPT_FAILED";
      await categoryPromptRepository.failRequest(request.id, code, errorMessages[code] ?? errorMessages.CATEGORY_PROMPT_FAILED).catch(() => undefined);
    }
  }

  async function materialize(params: { suiteId: string }, requestBody: unknown) {
    if (!deps.taskRepository || !deps.planRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const body = asRecord(requestBody, { allowArrays: true });
    const snapshotId = typeof body.planSnapshotId === "string" ? body.planSnapshotId : undefined;
    let snapshot = snapshotId ? await deps.planRepository.getSnapshot(snapshotId) : await deps.planRepository.getLatestSnapshot(suite.id);
    if (!snapshot || snapshot.suiteId !== suite.id) return fail("INVALID_PLAN_SNAPSHOT", snapshotId && workspaceOwnerId() ? 404 : 409);
    if (snapshot.phase === "structure_plan" && snapshot.confirmationStatus === "confirmed") {
      const requests = await listCategoryRequestsForSnapshot(snapshot);
      const items = materializeCategoryPlanItems(snapshot, requests);
      if (!items) return fail("CATEGORY_PROMPTS_NOT_READY", 409);
      if (!samePlanItems(snapshot.items, items)) {
        const sourceSnapshot = await resolveCategorySourceSnapshot(snapshot);
        const next: PlanSnapshot = {
          ...snapshot, id: randomUUID(), revisionNumber: snapshot.revisionNumber + 1,
          revisionKind: "human", parentSnapshotId: snapshot.id, items,
          categoryOutputs: Object.fromEntries(requests.map(request => [request.categoryCode, {
            categoryTemplateVersionId: request.templateVersionId, categoryRequestId: request.id,
            status: request.status, requestedCount: request.requestedCount,
            items: request.items as unknown as Record<string, unknown>[],
            errorCode: request.errorCode, errorMessage: request.errorMessage,
          }])),
          requestSummary: { ...snapshot.requestSummary, phase: "task_materialization", sourceSnapshotId: sourceSnapshot.id },
          createdAt: new Date().toISOString(),
        };
        snapshot = await appendMaterializedSnapshot(next, items);
      }
    }
    if (!snapshot.items.length) return fail("INVALID_PLAN_SNAPSHOT", 409);
    const result = await deps.taskRepository.createTasksFromSnapshot(suite.id, snapshot, await deps.repository.getInputImages(suite.id));
    return ok({ planSnapshotId: snapshot.id, tasks: result.tasks, createdTaskIds: result.created.map((task) => task.id) }, result.created.length ? 201 : 200);
  }

  return { structure, categories, enqueueCategories, materialize };
}

export type PlanGeneration = ReturnType<typeof createPlanGeneration>;
