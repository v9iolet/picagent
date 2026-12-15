import { isUuid } from "./http/validators.js";
import { pipelineJob, type StudioJobs } from "./queue/studio-jobs.js";
import { isTransientError, type QueueJob } from "./queue/runtime.js";
import type { PlanGeneration } from "./services/plan-generation.js";
import type { createBaseGeneration } from "./services/base-generation.js";
import type { CategoryPromptRepository } from "./types.js";
import type { ViralVideoRepository, ViralFeedSummary } from "./repositories/viral-video-repository.js";
import { randomUUID } from "node:crypto";
import { requiresPureWhiteMainImage, suitePlatformDefaults } from "@picagent/shared/platform-main-background";
import { mergeProductCardFacts, readProductCardSnapshot } from "@picagent/shared/product-card";
import { productNameFor } from "@picagent/shared/product-name";
import { SUITE_CATEGORY_GROUPS, SMART_SUITE_STRUCTURE_PRESET, validSuiteCounts, textOverlayMode } from "@picagent/shared/suite-categories";
import { resolveSellingPointLayouts, sellingPointLayoutInput, SELLING_POINT_LAYOUTS } from "@picagent/shared/selling-point-layouts";
import { resolveVisualStyle } from "@picagent/shared/visual-styles";
import { isSuiteDomain } from "@picagent/shared/suite-domains";
import { resolveDeliverySlots, type DeliveryEditChildLike } from "@picagent/shared/workbench-delivery";
import { errorMessages, fail } from "./api-errors.js";
import { ok, asRecord, dataOf, now, type AppResponse } from "./api-response.js";
import type { ListingRepository } from "./listing-copy.js";
import { aplusPlanningView, publicAplusRun, readAplusRunConfig } from "./aplus/aplus-plan.js";
import type { LayeredDesign } from "./services/suite-layered-compositor.js";
import { pendingVisualAudit } from "./services/visual-qc.js";
import { readVisualQcSummary } from "@picagent/shared/visual-qc";
import { resolvePublishedProductCardSnapshot } from "./product-cards-api.js";
import { buildReplicaReferencePreviewUrl } from "./replica/replica-pipeline.js";
import type {
  InputImage,
  PipelineRepository,
  PlanRepository,
  PlanSnapshot,
  PlatformRepository,
  ProductCardRepository,
  PromptRepository,
  ReplicaRepository,
  StorageAdapter,
  StructurePlanV2,
  SuitePipelineRun,
  SuiteOrigin,
  SuiteRepository,
  SuiteTask,
  TaskRepository,
} from "./types.js";
import {
  planSnapshotView,
  isStructurePlanV2,
  taskView,
  taskAttemptView,
  taskSlotView,
  taskVersionView,
} from "./suite-views.js";

interface SuitePipelineDependencies {
  missingCreationModel?(imageOnly?: boolean): Promise<AppResponse | null>;
  repository: SuiteRepository;
  storage: StorageAdapter;
  platformRepository?: PlatformRepository;
  promptRepository?: PromptRepository;
  planRepository?: PlanRepository;
  taskRepository?: TaskRepository;
  viralVideoRepository: ViralVideoRepository;
  replicaRepository?: ReplicaRepository;
  productCardRepository?: ProductCardRepository;
  pipelineRepository: PipelineRepository;
  listingRepository: ListingRepository;
  hasPlanningModel(): boolean;
  jobs: StudioJobs;
  planGeneration: PlanGeneration;
  categoryPromptRepository: CategoryPromptRepository;
  baseGeneration: ReturnType<typeof createBaseGeneration>;
  generateImages(run: SuitePipelineRun, tasks: SuiteTask[], key: string): Promise<void>;
  startListingCopy(
    runId: string,
    suiteId: string,
    config: SuitePipelineRun["config"],
    images: InputImage[],
  ): Promise<void>;
  appendConfirmedSnapshot(candidate: PlanSnapshot): Promise<PlanSnapshot>;
  loadSuiteImageEditChildren(tasks: SuiteTask[]): Promise<DeliveryEditChildLike[]>;
}

class PipelineError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message || errorMessages[code] || errorMessages.PIPELINE_FAILED);
  }
}

function stageError(fallback: string, code: unknown, message: unknown) {
  const resolvedCode = typeof code === "string" && code.trim() ? code : fallback;
  return new PipelineError(
    resolvedCode,
    typeof message === "string" && message.trim()
      ? message
      : errorMessages[resolvedCode] ?? errorMessages[fallback],
  );
}

function checkResponse(response: AppResponse, fallback: string) {
  if (response.status < 400) return;
  const error = "error" in response.body ? response.body.error : null;
  throw stageError(fallback, error?.code, error?.message);
}

const buildCategoryGroups = (config: SuitePipelineRun["config"]) => {
  const raw = asRecord(config.counts);
  const value = (key: string, fallback: number) =>
    raw[key] === undefined ? fallback : typeof raw[key] === "number" || typeof raw[key] === "string"
      ? Number(raw[key]) : NaN;
  const { main, selling_points, lifestyle, other } = SUITE_CATEGORY_GROUPS;
  const sellingPointCount =
    raw.selling_points !== undefined
      ? value("selling_points", selling_points.defaultCount)
      : raw.sellingPoint !== undefined
        ? value("sellingPoint", selling_points.defaultCount)
        : raw.feature_benefit !== undefined || raw.material_detail !== undefined
          ? value("feature_benefit", 0) + value("material_detail", 0)
          : selling_points.defaultCount;
  const group = (definition: (typeof SUITE_CATEGORY_GROUPS)[keyof typeof SUITE_CATEGORY_GROUPS], count: number) => ({
    categories: definition.categories,
    mode: definition.mode,
    count,
  });
  return {
    main: group(main, value("main", value("main_image_count", main.defaultCount))),
    selling_points: group(selling_points, sellingPointCount),
    lifestyle: group(lifestyle, value("lifestyle", value("lifestyle_use", lifestyle.defaultCount))),
    other: group(other, value("other", other.defaultCount)),
  };
};

const DEFAULT_SUITE_PLACEHOLDER_NAMES = new Set([
  "",
  "未命名",
  "未命名套图",
  "未命名商品套图",
  "未命名方案",
  "新建套图",
  "新建商品套图",
  "商品套图",
]);

function isDefaultSuitePlaceholderName(suiteName: string, firstImageFilename?: string): boolean {
  const trimmed = suiteName.trim();
  if (DEFAULT_SUITE_PLACEHOLDER_NAMES.has(trimmed)) return true;
  if (firstImageFilename) {
    const derivedFromFilename = productNameFor(undefined, firstImageFilename).trim();
    if (derivedFromFilename && trimmed === derivedFromFilename) return true;
  }
  return false;
}

function smartExclusions(config: SuitePipelineRun["config"], changes: Record<string, unknown> = {}) {
  const removed = [
    ...(Array.isArray(config.excludedCategories) ? config.excludedCategories : []),
    ...(Array.isArray(changes.removedCategories) ? changes.removedCategories : []),
    ...Object.entries(asRecord(changes.counts)).filter(([, count]) => count === 0).map(([key]) => key),
  ];
  const excluded = new Set(removed);
  for (const [key, group] of Object.entries(SUITE_CATEGORY_GROUPS)) {
    if (excluded.has(key)) group.categories.forEach(category => excluded.add(category));
  }
  return SMART_SUITE_STRUCTURE_PRESET.selected_detail_categories.filter(code => excluded.has(code));
}

function normalizeVisualConfig(config: SuitePipelineRun["config"]): SuitePipelineRun["config"] {
  const { count } = buildCategoryGroups(config).selling_points;
  const smart = config.mode === "smart";
  return {
    ...config,
    visualStyle: resolveVisualStyle(config.visualStyle).id,
    textOverlayMode: textOverlayMode(config.textOverlayMode),
    productDomain: isSuiteDomain(config.productDomain) ? config.productDomain : "auto",
    sellingPointLayouts: smart ? [] : resolveSellingPointLayouts(config.sellingPointLayouts, count).map(({ id }) => id),
  };
}

export function createSuitePipeline(deps: SuitePipelineDependencies) {
  const { pipelineRepository, listingRepository, jobs, appendConfirmedSnapshot, loadSuiteImageEditChildren } = deps;
  const enqueueCategories = jobs.pipeline("suite-categories", (run, last) => executePipeline(run, last));
  // A redelivery after confirmation must rejoin the same category job instead
  // of starting another round of model calls in the structure job.
  const enqueue = jobs.pipeline("suite-plan", (run, last) =>
    run.structureSnapshotId ? enqueueCategories(run) : executePipeline(run, last));
  jobs.pipeline("suite-after-base", (run, last) =>
    run.structureSnapshotId ? enqueueCategories(run) : executePipeline(run, last, true));

  async function activeRunTasks(run: SuitePipelineRun) {
    const ids = new Set(run.taskIds);
    const tasks = await deps.taskRepository?.listTasks(run.suiteId) ?? [];
    return tasks.filter(task => ids.has(task.id) && task.status !== "archived");
  }

  async function executePipeline(run: SuitePipelineRun, last: boolean, refined = false) {
    const { suiteId, config } = run;
    try {
      const resumePhase = run.currentPhase;
      const executionKey = `${run.idempotencyKey}:r${run.resumeCount ?? 0}`;
      if (resumePhase === "image_generating" && run.taskIds?.length) {
        const tasks = await activeRunTasks(run);
        if (!tasks.length) throw new PipelineError("NO_TASKS_TO_GENERATE");
        await deps.generateImages(run, tasks, executionKey + ":images");
        return;
      }
      const images = await deps.repository.getInputImages(suiteId);
      const platform =
        typeof config.platform === "string" && deps.platformRepository
          ? await deps.platformRepository.find(config.platform)
          : null;
      if (typeof config.platform === "string" && deps.platformRepository && !platform)
        throw new Error("PLATFORM_NOT_FOUND");
      const refineRequired =
        platform?.mainImageBackground === "pure_white_required" ||
        config.refineBaseImages === true ||
        (platform?.mainImageBackground === "white_preferred" && config.refineBaseImages !== false);
      if (resumePhase === "base_refining" && refineRequired && deps.promptRepository) {
        const [baseTemplate] = await deps.promptRepository.listPublished("base_refine");
        if (baseTemplate) {
          if (!refined) {
            const children: QueueJob[] = [];
            try {
              for (const image of images.filter(image => !image.currentBaseVersionId)) {
                const result = await deps.baseGeneration({ suiteId, inputImageId: image.id }, `${executionKey}:base:${image.id}`, {
                  templateVersionId: baseTemplate.templateVersionId,
                  dynamicInput: {
                    source_image_ids: image.id,
                    background_target: platform?.mainImageBackground === "pure_white_required"
                      ? "纯白背景 RGB 255，无文字、Logo、水印或装饰" : "干净白底或浅色背景",
                  },
                }, children);
                if (result.status >= 400) throw new PipelineError("BASE_REFINE_FAILED");
              }
              if (children.length) {
                await jobs.queue.enqueueFlow(pipelineJob("suite-after-base", run), children);
                return;
              }
            } catch (error) {
              await Promise.all(children.map(child => deps.repository.failBaseGeneration(
                child.data.jobId!, "GENERATION_INTERRUPTED", "精修任务入队失败", now(),
              )));
              throw error instanceof PipelineError ? error : new PipelineError("PIPELINE_INTERRUPTED");
            }
          }
          const failed = (
            await Promise.all(
              images.map(async (image) => {
                const attempts = await deps.repository.listGenerationAttempts(suiteId, image.id);
                return attempts.find((attempt) => attempt.idempotencyKey === `${executionKey}:base:${image.id}`);
              }),
            )
          ).find((attempt) => attempt?.status === "failed");
          if (failed) {
            await pipelineRepository.updateRun(run.id, {
              status: "waiting_base_refine_decision",
              currentPhase: "base_refining",
              errorCode: failed.errorCode ?? "BASE_REFINE_FAILED",
              errorMessage: failed.errorMessage ?? "白底精修失败",
              updatedAt: now(),
            });
            return;
          }
        }
      }
      let rawSnapshot: PlanSnapshot | null =
        run.structureSnapshotId && deps.planRepository
          ? await deps.planRepository.getSnapshot(run.structureSnapshotId)
          : null;
      if (!rawSnapshot) {
        if (["category_prompting", "image_generating", "done"].includes(resumePhase))
          throw new PipelineError("STRUCTURE_PLAN_FAILED");
        await pipelineRepository.updateRun(run.id, { currentPhase: "structure_planning", updatedAt: now() });
        if (!deps.promptRepository || !deps.planRepository || !deps.hasPlanningModel())
          throw new Error("LLM_NOT_CONFIGURED");
        const structureTemplates = await deps.promptRepository.listPublished("structure_plan");
        const structureTemplate =
          structureTemplates.find((item) => item.inputSchema.some((field) => field.key === "category_groups")) ??
          structureTemplates[0];
        if (!structureTemplate) throw new PipelineError("PLAN_TEMPLATE_NOT_FOUND");
        const smart = config.mode === "smart";
        const allowed = new Set(structureTemplate.inputSchema.map((field) => field.key));
        const required = ["target_market_country", "aspect_ratio", "main_image_background"];
        if (!smart) required.push("category_groups");
        if (required.some((key) => !allowed.has(key))) throw new PipelineError("PLAN_TEMPLATE_OUTDATED");
        const groups = buildCategoryGroups(config);
        const style = resolveVisualStyle(config.visualStyle);
        const visualStyle = `${style.name}：${style.promptDirective}`;
        const layouts = smart ? [] : resolveSellingPointLayouts(config.sellingPointLayouts, groups.selling_points.count);
        const details = Object.values(groups)
          .filter((group) => group.categories[0] !== "main")
          .reduce((sum, group) => sum + group.count, 0);
        const productCardSnapshot = readProductCardSnapshot(config.productCardSnapshot);
        const rawSellingPoints = typeof config.sellingPoints === "string" ? config.sellingPoints : "";
        const trimmedSellingPoints = rawSellingPoints.trim();
        const productName = productCardSnapshot
          ? productCardSnapshot.name
          : productNameFor(config.sellingPoints, images[0]?.originalFilename);
        const humanSupplement = productCardSnapshot
          ? mergeProductCardFacts(productCardSnapshot, trimmedSellingPoints)
          : rawSellingPoints;
        const emphasisRequirements = productCardSnapshot
          ? trimmedSellingPoints
          : rawSellingPoints;
        const excluded = new Set(smart ? smartExclusions(config) : []);
        const categories = SMART_SUITE_STRUCTURE_PRESET.selected_detail_categories.filter(code => !excluded.has(code));
        const dynamicInput: Record<string, unknown> = {
          platform: config.platform ?? "",
          target_market_country: config.targetMarket ?? "",
          output_language: config.outputLanguage ?? "中文",
          product_name: productName,
          human_supplement: humanSupplement,
          emphasis_requirements: emphasisRequirements,
          aspect_ratio: config.aspectRatio ?? "1:1",
          visual_style: visualStyle,
          text_overlay_mode: config.textOverlayMode,
          product_domain: config.productDomain ?? "auto",
          ...(layouts.length > 0 && { selling_point_layouts: sellingPointLayoutInput(layouts) }),
          main_image_background: requiresPureWhiteMainImage(platform) ? "pure_white_required" : "flexible",
          main_image_count: smart ? SMART_SUITE_STRUCTURE_PRESET.main_image_count : groups.main.count,
          detail_image_count_min: !smart && groups.main.count === 0 ? 1 : 0,
          detail_image_count_max: smart ? SMART_SUITE_STRUCTURE_PRESET.detail_image_count_max : details,
          ...(!smart && { category_groups: JSON.stringify(groups) }),
          selected_detail_categories: JSON.stringify(categories),
          category_requirements: JSON.stringify(Object.fromEntries(categories.map(code => [code, SMART_SUITE_STRUCTURE_PRESET.category_requirements[code]]))),
        };
        const planResponse = await deps.planGeneration.structure({ suiteId }, `${executionKey}:structure`, {
            templateVersionId: structureTemplate.templateVersionId,
            dynamicInput: Object.fromEntries(Object.entries(dynamicInput).filter(([key]) => allowed.has(key))),
            humanInput: {
              visualStyleId: style.id,
              ...(!allowed.has("text_overlay_mode") && { textOverlayMode: config.textOverlayMode }),
              ...(!allowed.has("product_domain") && { productDomain: config.productDomain }),
            },
            useOriginalImages: resumePhase !== "base_refining" && !refined,
        }, last);
        checkResponse(planResponse, "STRUCTURE_PLAN_FAILED");
        const planAttemptId = String(asRecord(dataOf(planResponse)).attemptId ?? "");
        if (!planAttemptId) throw new PipelineError("STRUCTURE_PLAN_FAILED");
        const attempt = await deps.planRepository.getAttempt(planAttemptId);
        if (!attempt?.snapshotId)
          throw stageError("STRUCTURE_PLAN_FAILED", attempt?.errorCode, attempt?.errorMessage);
        rawSnapshot = await deps.planRepository.getSnapshot(attempt.snapshotId);
        if (!rawSnapshot) throw new PipelineError("STRUCTURE_PLAN_FAILED");
        if (rawSnapshot.confirmationStatus !== "confirmed") {
          const structure = rawSnapshot.structure as StructurePlanV2 | null;
          const missing = Boolean(
            structure &&
              (structure.status !== "READY_FOR_REVIEW" ||
                (Number(dynamicInput.main_image_count) > 0 && structure.mainAllocation.missingFacts.length) ||
                structure.categoryAllocations.some((item) => item.count > 0 && item.missingFacts.length)),
          );
          if (missing) {
            await pipelineRepository.updateRun(run.id, {
              status: "waiting_human_input",
              currentPhase: "structure_planning",
              errorCode: "MISSING_FACTS",
              errorMessage: "请补充卖点或调整分组数量",
              updatedAt: now(),
            });
            return;
          }
          const confirmed: PlanSnapshot = {
            ...rawSnapshot,
            id: randomUUID(),
            revisionNumber: rawSnapshot.revisionNumber + 1,
            revisionKind: "human",
            parentSnapshotId: rawSnapshot.id,
            confirmationStatus: "confirmed",
            confirmationMode: "auto",
            requestSummary: {
              ...rawSnapshot.requestSummary,
              // Preserve the choices for category templates even when the structure template predates them.
              ...(!allowed.has("visual_style") && { visualStyle }),
              ...(!allowed.has("selling_point_layouts") && layouts.length > 0 && {
                sellingPointLayoutIds: layouts.map(({ id }) => id),
              }),
            },
            confirmedAt: now(),
            createdAt: now(),
          };
          rawSnapshot = await appendConfirmedSnapshot(confirmed);
        }
      }
      if (!rawSnapshot || rawSnapshot.confirmationStatus !== "confirmed") throw new PipelineError("STRUCTURE_PLAN_FAILED");
      if (!run.structureSnapshotId) {
        const confirmed = await pipelineRepository.updateRun(run.id, {
          structureSnapshotId: rawSnapshot.id, currentPhase: "category_prompting", updatedAt: now(),
        });
        if (confirmed) await enqueueCategories(confirmed);
        return;
      }
      if (config.listingCopy === true) {
        await deps.startListingCopy(run.id, suiteId, config, images)
          .catch(() => console.error("Could not start listing copy for pipeline", run.id));
      }

      let taskRows: SuiteTask[] = [];
      const canReuseTasks = Boolean(run.taskIds?.length) && !["base_refining"].includes(resumePhase);
      if (canReuseTasks && deps.taskRepository) {
        const allTasks = await deps.taskRepository.listTasks(suiteId);
        const ids = new Set(run.taskIds ?? []);
        taskRows = ids.size ? allTasks.filter((task) => ids.has(task.id)) : allTasks;
      }
      if (!taskRows.length) {
        await pipelineRepository.updateRun(run.id, { currentPhase: "category_prompting", updatedAt: now() });
        const categoryKey = `${executionKey}:categories`;
        const categoryResponse = await deps.planGeneration.categories({ suiteId }, categoryKey, { planSnapshotId: rawSnapshot.id }, last);
        checkResponse(categoryResponse, "CATEGORY_PROMPT_FAILED");
        const categoryRequests = (await deps.categoryPromptRepository.listRequests(rawSnapshot.id))
          .filter(row => row.idempotencyKey.startsWith(categoryKey + ":"));
        const failedCategory = categoryRequests.find((row) => row.status === "failed");
        if (failedCategory)
          throw stageError("CATEGORY_PROMPT_FAILED", failedCategory.errorCode, failedCategory.errorMessage);
        const tasksResponse = await deps.planGeneration.materialize({ suiteId }, { planSnapshotId: rawSnapshot.id });
        checkResponse(tasksResponse, "TASK_MATERIALIZATION_FAILED");
        const taskData = dataOf(tasksResponse);
        if (taskData && typeof taskData === "object" && deps.taskRepository) {
          const { tasks } = asRecord(taskData);
          const rows = Array.isArray(tasks) ? (tasks as Array<Record<string, unknown>>) : [];
          const ids = rows.flatMap((row) => (typeof row.id === "string" ? [row.id] : []));
          await pipelineRepository.updateRun(run.id, { taskIds: ids, updatedAt: now() });
          taskRows = (await deps.taskRepository.listTasks(suiteId)).filter((task) => ids.includes(task.id));
          for (const task of taskRows)
            await deps.taskRepository.updateTask(task.id, {
              generationParams: {
                ...task.generationParams,
                ...(typeof config.layoutRenderMode === "string" && { layoutRenderMode: config.layoutRenderMode }),
                ratio: config.aspectRatio ?? task.generationParams.ratio ?? (task.imageType === "main" ? "1:1" : "3:4"),
                size: config.size ?? task.generationParams.size ?? "1K",
              },
            });
        }
      }
      if (!deps.taskRepository || !taskRows.length) throw new PipelineError("TASK_MATERIALIZATION_FAILED");
      const current = await pipelineRepository.updateRun(run.id, { currentPhase: "image_generating", updatedAt: now() });
      if (current) {
        const ids = new Set(taskRows.map(t => t.id));
        const tasks = (await deps.taskRepository.listTasks(suiteId)).filter(t => ids.has(t.id) && t.status !== "archived");
        await deps.generateImages(current, tasks, executionKey + ":images");
      }
    } catch (error) {
      if (!last && isTransientError(error)) throw error;
      const failure = error instanceof PipelineError
        ? error
        : stageError("PIPELINE_FAILED", error instanceof Error ? error.message : undefined, undefined);
      await pipelineRepository.updateRun(run.id, {
        status: "failed",
        errorCode: failure.code,
        errorMessage: failure.message,
        updatedAt: now(),
        completedAt: now(),
      });
    }
  };

  const cloneSuiteInputs = async (images: InputImage[], targetSuiteId: string, copiedKeys?: string[]) => {
    for (const [index, image] of images.entries()) {
      const id = randomUUID();
      const originalKey = `suites/${targetSuiteId}/inputs/${id}/original`;
      const thumbnailKey = `suites/${targetSuiteId}/inputs/${id}/thumbnail`;
      const generationKey = `suites/${targetSuiteId}/inputs/${id}/generation-input.jpg`;
      const [original, thumbnail, generation] = await Promise.all([
        deps.storage.get(image.originalObjectKey),
        deps.storage.get(image.thumbnailObjectKey),
        deps.storage.get(image.originalObjectKey.replace(/\/original$/, "/generation-input.jpg")),
      ]);
      if (!original || !thumbnail) throw new Error("INPUT_OBJECT_NOT_FOUND");
      copiedKeys?.push(originalKey, thumbnailKey, generationKey);
      await deps.storage.put({ key: originalKey, bytes: original.bytes, contentType: original.contentType });
      await deps.storage.put({ key: thumbnailKey, bytes: thumbnail.bytes, contentType: thumbnail.contentType });
      if (generation)
        await deps.storage.put({ key: generationKey, bytes: generation.bytes, contentType: generation.contentType });
      await deps.repository.createInputImage({
        id,
        suiteId: targetSuiteId,
        ordinal: index + 1,
        originalObjectKey: originalKey,
        thumbnailObjectKey: thumbnailKey,
        sha256: image.sha256,
        width: image.width,
        height: image.height,
        mimeType: image.mimeType,
        originalFilename: image.originalFilename,
        currentBaseVersionId: null,
        createdAt: now(),
      });
    }
  };

  // A new draft accepts multipart uploads before the first run is submitted.
  async function cloneDraft(name: string, sourceId: string, imageIds: string[], key?: string) {
    const source = await deps.repository.getSuite(sourceId);
    if (!source || source.origin !== "suite_studio") return fail("INVALID_SUITE_ID", 404);
    const selected = (await deps.repository.getInputImages(source.id)).filter(image => imageIds.includes(image.id));
    if (selected.length !== imageIds.length) return fail("INVALID_INPUT_IMAGE", 404);
    // Only the request that created this draft may populate it or roll it back.
    const draftId = randomUUID();
    const draft = await deps.repository.createSuite(name, key && `clone-draft:${key}`, "suite_studio", draftId);
    if (draft.id !== draftId) {
      const existing = await deps.repository.getInputImages(draft.id);
      if (existing.length !== selected.length || selected.some((image, index) => existing[index]?.sha256 !== image.sha256)) {
        return fail("INVALID_INPUT_IMAGE", 409, "该请求对应的草稿原图已变化，请重新提交。");
      }
      return ok(draft, 201);
    }
    const copiedKeys: string[] = [];
    try {
      await cloneSuiteInputs(selected, draft.id, copiedKeys);
    } catch (error) {
      const removed = await deps.repository.deleteSuite?.(draft.id).catch(() => null);
      if (removed) await Promise.allSettled(copiedKeys.map(key => deps.storage.delete(key)));
      if (error instanceof Error && error.message === "INPUT_OBJECT_NOT_FOUND") return fail("PLAN_INPUT_IMAGE_NOT_FOUND", 409);
      return fail("STORAGE_WRITE_FAILED", 500, "复制历史原图失败，请稍后重试。");
    }
    return ok(draft, 201);
  }

  async function validateCounts(config: SuitePipelineRun["config"]) {
    if (config.mode === "smart") return;
    const { main, selling_points, lifestyle, other } = buildCategoryGroups(config);
    const code = String(config.platform ?? "");
    const profile = code && deps.platformRepository ? await deps.platformRepository.find(code) : null;
    const white = profile ? requiresPureWhiteMainImage(profile) : suitePlatformDefaults(code)?.defaultCounts.main === 1;
    if ([selling_points, lifestyle, other].some(group => !Number.isInteger(group.count) || group.count < 0) || other.count > other.categories.length ||
        !validSuiteCounts(main.count, selling_points.count + lifestyle.count + other.count, white)) {
      return fail("PROMPT_INPUT_INVALID", 400, white && main.count < 1
        ? "该平台须至少生成一张白底主图。" : "分组数量配置无效，套图总数须为 1–12 张。");
    }
  }

  async function startRun(idempotencyKey: string | undefined, payload: unknown) {
    if (!idempotencyKey) return fail("MISSING_IDEMPOTENCY_KEY");
    const body = asRecord(payload);
    const rawConfig = asRecord(body.config);
    const { productCardId: rawProductCardId, productCardSnapshot: _ignoredSnapshot, ...restConfig } = rawConfig;
    const config = normalizeVisualConfig(restConfig);
    const cloneSpec =
      body.cloneFrom && typeof body.cloneFrom === "object" && !Array.isArray(body.cloneFrom)
        ? (body.cloneFrom as Record<string, unknown>)
        : null;
    const sourceId =
      typeof body.cloneFrom === "string"
        ? body.cloneFrom
        : typeof cloneSpec?.suiteId === "string"
          ? cloneSpec.suiteId
          : typeof body.suiteId === "string"
            ? body.suiteId
            : null;
    if (sourceId !== null && !isUuid(sourceId)) return fail("INVALID_SUITE_ID", 404);
    let suite = sourceId ? await deps.repository.getSuite(sourceId) : null;
    if (sourceId && !suite) return fail("INVALID_SUITE_ID", 404);
    const isClone = typeof body.cloneFrom === "string" || Boolean(cloneSpec);
    if (!isClone && suite?.origin === "viral_video") return fail("INVALID_SUITE_ORIGIN", 400);
    if ("runId" in body) {
      const latest = suite && (await pipelineRepository.getLatestRun(suite.id));
      return latest?.status === "running" ? fail("PIPELINE_ALREADY_RUNNING", 409) : fail("INVALID_PIPELINE_START");
    }
    if (suite?.origin === "aplus" && !isClone) return fail("INVALID_SUITE_ORIGIN", 400);
    const createdAt = now();
    const cardResult = await resolvePublishedProductCardSnapshot(
      rawProductCardId,
      deps.productCardRepository,
      createdAt,
    );
    if (!cardResult.ok) return cardResult.response;
    if (suite && !isClone) {
      const existing = (await pipelineRepository.listRuns(suite.id)).find(
        (item) => item.idempotencyKey === idempotencyKey,
      );
      if (existing) {
        return ok({ suiteId: suite.id, pipeline: existing }, existing.status === "running" ? 202 : 200);
      }
    }
    const invalidCounts = await validateCounts(config);
    if (invalidCounts) return invalidCounts;
    if (Array.isArray(config.sellingPointLayouts) && config.sellingPointLayouts.length) {
      const [template] = await deps.promptRepository?.listPublished("category_prompt") ?? [];
      if (!template) return fail("CATEGORY_PROMPT_TEMPLATE_NOT_FOUND", 404);
      if (!template.inputSchema.some(field => field.key === "selling_point_layouts")) {
        return fail("CATEGORY_TEMPLATE_LAYOUTS_UNSUPPORTED", 409);
      }
    }
    const missing = await deps.missingCreationModel?.();
    if (missing) return missing;
    const productCardSnapshot = cardResult.snapshot;
    if (productCardSnapshot) {
      config.productCardId = productCardSnapshot.cardId;
      config.productCardSnapshot = productCardSnapshot;
    }
    if (isClone) {
      const source = suite!;
      const imageIds =
        cloneSpec && Array.isArray(cloneSpec.imageIds)
          ? new Set(cloneSpec.imageIds.filter((id): id is string => typeof id === "string"))
          : undefined;
      const originals = (await deps.repository.getInputImages(source.id)).filter((image) => !imageIds || imageIds.has(image.id));
      suite = await deps.repository.createSuite(
        productCardSnapshot?.name || productNameFor(config.sellingPoints, originals[0]?.originalFilename),
        `${idempotencyKey}:suite`,
        "suite_studio",
      );
      if (!(await deps.repository.getInputImages(suite.id)).length)
        await cloneSuiteInputs(originals, suite.id);
    }
    if (!suite)
      suite = await deps.repository.createSuite(
        productCardSnapshot?.name || productNameFor(config.sellingPoints),
        `${idempotencyKey}:suite`,
        "suite_studio",
      );
    try {
      const { run, duplicate } = await pipelineRepository.createRun({
        id: randomUUID(),
        suiteId: suite.id,
        idempotencyKey,
        status: "running",
        currentPhase: "structure_planning",
        resumeCount: 0,
        lastResumeKey: null,
        resumeKeys: [],
        structureSnapshotId: null,
        taskIds: [],
        config,
        errorCode: null,
        errorMessage: null,
        createdAt,
        updatedAt: createdAt,
        completedAt: null,
      });
      if (!duplicate) {
        if (!isClone && productCardSnapshot && deps.repository.renameSuite) {
          const images = await deps.repository.getInputImages(suite.id);
          if (isDefaultSuitePlaceholderName(suite.name, images[0]?.originalFilename)) {
            const renamed = await deps.repository.renameSuite(suite.id, productCardSnapshot.name);
            if (renamed) suite = renamed;
          }
        }
        await enqueue(run);
      }
      return ok({ suiteId: suite.id, pipeline: run }, run.status === "running" ? 202 : 200);
    } catch (error) {
      if (error instanceof Error && error.message === "PIPELINE_ALREADY_RUNNING") return fail(error.message, 409);
      throw error;
    }
  }

  async function resumeRun(suiteId: string, idempotencyKey: string | undefined, payload: unknown) {
    if (!idempotencyKey?.trim()) return fail("MISSING_IDEMPOTENCY_KEY");
    const suite = await deps.repository.getSuite(suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    if (suite.origin === "aplus" || suite.origin === "viral_video") return fail("INVALID_SUITE_ORIGIN", 400);
    const current = await pipelineRepository.getLatestRun(suite.id);
    if (!current) return fail("PIPELINE_NOT_FOUND", 404);
    const body = asRecord(payload, { allowArrays: true });
    const action = String(body.action ?? "");
    const usedKey = (run: SuitePipelineRun) =>
      run.lastResumeKey === idempotencyKey || run.resumeKeys?.includes(idempotencyKey);
    if (usedKey(current)) return ok({ suiteId: suite.id, pipeline: current }, 202);
    let config = current.config;
    let phase: SuitePipelineRun["currentPhase"] = "base_refining";
    if (action === "retry_base_refine" || action === "skip_base_refine") {
      if (current.status !== "waiting_base_refine_decision") return fail("PIPELINE_ACTION_NOT_ALLOWED", 409);
    } else if (action === "submit_missing_facts") {
      phase = "structure_planning";
      if (current.status !== "waiting_human_input") return fail("PIPELINE_ACTION_NOT_ALLOWED", 409);
    } else if (action === "resume_after_interrupt") {
      phase = current.currentPhase;
      if (current.status !== "failed" || current.errorCode !== "PIPELINE_INTERRUPTED")
        return fail("PIPELINE_ACTION_NOT_ALLOWED", 409);
    } else if (action === "retry_failed") {
      if (suite.origin !== "suite_studio") return fail("INVALID_SUITE_ORIGIN", 400);
      if (current.status !== "failed" && current.status !== "partial_failed")
        return fail("PIPELINE_ACTION_NOT_ALLOWED", 409);
      if (current.taskIds?.length) {
        if (!(await activeRunTasks(current)).length) return fail("NO_TASKS_TO_GENERATE", 409);
        phase = "image_generating";
      } else if (current.structureSnapshotId) phase = "category_prompting";
      else if (current.currentPhase !== "base_refining") phase = "structure_planning";
      const missing = await deps.missingCreationModel?.(phase === "image_generating" || phase === "base_refining");
      if (missing) return missing;
    } else return fail("INVALID_PIPELINE_ACTION", 400);
    if (action === "skip_base_refine") {
      const platform =
        typeof config.platform === "string" && deps.platformRepository
          ? await deps.platformRepository.find(config.platform)
          : null;
      if (platform?.mainImageBackground === "pure_white_required") return fail("PURE_WHITE_REQUIRED", 409);
      config = { ...config, refineBaseImages: false };
    }
    if (action === "retry_base_refine") config = { ...config, refineBaseImages: true };
    if (action === "submit_missing_facts") {
      const supplement =
        typeof body.supplementText === "string"
          ? body.supplementText
          : typeof body.sellingPoints === "string"
            ? body.sellingPoints
            : typeof body.humanSupplement === "string"
              ? body.humanSupplement
              : undefined;
      const previousSellingPoints = typeof config.sellingPoints === "string" ? config.sellingPoints : "";
      const mergedSellingPoints =
        supplement === undefined
          ? previousSellingPoints
          : [previousSellingPoints, supplement].filter(Boolean).join("\n");
      const previousCounts = asRecord(config.counts);
      const nextCounts = { ...previousCounts, ...asRecord(body.counts) };
      if (config.mode === "smart") {
        config = { ...config, excludedCategories: smartExclusions(config, body) };
      } else if (Array.isArray(body.removedCategories))
        for (const category of body.removedCategories.filter((value): value is string => typeof value === "string")) {
          if (category === "feature_benefit" || category === "material_detail") nextCounts.selling_points = 0;
          else if (category === "lifestyle_use") nextCounts.lifestyle = 0;
        }
      config = normalizeVisualConfig({ ...config, sellingPoints: mergedSellingPoints, counts: nextCounts });
      const invalidCounts = await validateCounts(config);
      if (invalidCounts) return invalidCounts;
    }
    const updated = await pipelineRepository.resumeRun(current, idempotencyKey, phase, config);
    if (!updated) {
      const latest = await pipelineRepository.getRun(current.id);
      if (latest && usedKey(latest)) return ok({ suiteId: suite.id, pipeline: latest }, 202);
      return fail("PIPELINE_ACTION_NOT_ALLOWED", 409);
    }
    await enqueue(updated);
    return ok({ suiteId: suite.id, pipeline: updated }, 202);
  }

  async function getStudioState(suiteId: string, expectedOrigin?: SuiteOrigin) {
    const suite = await deps.repository.getSuite(suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    if (expectedOrigin && suite.origin !== expectedOrigin) return fail("INVALID_SUITE_ORIGIN", 400);
    const isAplus = suite.origin === "aplus";
    if (!deps.taskRepository && !isAplus) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const [inputImages, latestPipeline, snapshot, tasks, batches, slots] = await Promise.all([
      deps.repository.getInputImages(suite.id),
      pipelineRepository.getLatestRun(suite.id),
      deps.planRepository?.getLatestSnapshot(suite.id) ?? Promise.resolve(null),
      deps.taskRepository?.listTasks(suite.id) ?? [],
      deps.taskRepository?.listBatches(suite.id) ?? [],
      deps.taskRepository?.listSlots(suite.id) ?? [],
    ]);
    const aplusLanguage = isAplus && latestPipeline ? readAplusRunConfig(latestPipeline)?.inputSnapshot.language : undefined;
    const activeTasks = tasks.filter((task) => task.status !== "archived");
    const taskAggregates = await Promise.all(
      activeTasks.map(async (task) => {
        const history = await deps.taskRepository!.listTaskVersions(task.id);
        return {
          ...taskView(task),
          versions: history.versions.map(taskVersionView),
          attempts: history.attempts.map(taskAttemptView),
          slots: slots.filter((slot) => slot.taskId === task.id).map(taskSlotView),
        };
      }),
    );
    const isReplica = suite.origin === "replica";
    const imageEditChildren = await loadSuiteImageEditChildren(activeTasks);
    const resolvedCards = resolveDeliverySlots(taskAggregates, imageEditChildren, {
      defaultTemplateVersionId: snapshot?.templateVersionId ?? null,
      preferLatestByTime: isReplica || isAplus,
      currentVersionsOnly: isAplus,
    });
    const [replicaReferences, replicaProducts] = isReplica && deps.replicaRepository
      ? await Promise.all([
          deps.replicaRepository.listReferences(suite.id),
          deps.replicaRepository.listProductImages(suite.id),
        ])
      : [[], []];
    const styleSketch = isReplica ? replicaProducts.length === 0 : false;
    const taskAggregateById = new Map(taskAggregates.map((task) => [task.id, task]));
    const replicaRefById = new Map(replicaReferences.map((ref) => [ref.id, ref]));
    const cards = isReplica
      ? resolvedCards.map((card) => {
          const task = taskAggregateById.get(card.parentTaskId);
          const replicaReferenceId = task?.replicaReferenceId ?? null;
          const replicaRef = replicaReferenceId ? replicaRefById.get(replicaReferenceId) ?? null : null;
          const replicaReferenceThumbnailUrl = replicaReferenceId
            ? buildReplicaReferencePreviewUrl(suite.id, replicaReferenceId, "thumbnail")
            : null;
          const taskReplicaSnapshot =
            task?.generationParams && typeof task.generationParams.replicaPromptSnapshot === "object" && task.generationParams.replicaPromptSnapshot !== null
              ? (task.generationParams.replicaPromptSnapshot as Record<string, unknown>)
              : null;
          const hasSnapshot = Object.keys(card.promptSnapshot ?? {}).length > 0;
          const promptSnapshot = card.isEditedDerived
            ? {
                ...(taskReplicaSnapshot ?? {}),
                ...(card.promptSnapshot ?? {}),
              }
            : hasSnapshot
              ? card.promptSnapshot
              : (taskReplicaSnapshot ?? card.promptSnapshot);
          const templateVersionId =
            card.templateVersionId ??
            (typeof taskReplicaSnapshot?.templateVersionId === "string" ? taskReplicaSnapshot.templateVersionId : null);
          const latestAttempt = task?.attempts.at(-1) ?? null;
          const isLatestFailed = latestAttempt?.status === "failed";
          return {
            ...card,
            templateVersionId,
            promptSnapshot,
            taskStatus: task?.status ?? "pending",
            promptDraft: task?.promptDraft ?? card.promptText,
            promptRevision: task?.promptRevision ?? 1,
            errorCode: isLatestFailed ? (latestAttempt?.errorCode ?? null) : null,
            errorMessage: isLatestFailed ? (latestAttempt?.errorMessage ?? null) : null,
            replicaReferenceId,
            replicaReferenceThumbnailUrl,
            replicaReferenceFilename: replicaRef?.filename ?? null,
            ...(styleSketch ? { styleSketch: true as const } : { styleSketch: false as const }),
          };
        })
      : isAplus
        ? resolvedCards.map((card) => {
            const task = taskAggregateById.get(card.parentTaskId)!;
            const latestAttempt = task.attempts.at(-1);
            return {
              ...card,
              actions: aplusLanguage && aplusLanguage !== "none" && card.previewUrl ? ["change_text"] : [],
              moduleCode: task.moduleCode,
              sizePreset: task.sizePreset,
              sortOrder: task.sortOrder,
              taskStatus: task.status,
              errorCode: latestAttempt?.status === "failed" ? latestAttempt.errorCode : null,
              errorMessage: latestAttempt?.status === "failed" ? latestAttempt.errorMessage : null,
            };
          }).sort((a, b) => (a.sortOrder ?? a.slotIndex) - (b.sortOrder ?? b.slotIndex))
        : resolvedCards.map((card) => {
            const task = taskAggregateById.get(card.parentTaskId)!;
            const latest = task.attempts.at(-1);
            const version = suite.origin === "suite_studio" && !card.isEditedDerived
              ? task.versions.find(version => version.id === card.versionId) : undefined;
            const design = version?.isCurrent ? version.contextSnapshot.layeredDesign as LayeredDesign | undefined : undefined;
            const { sellingPointLayoutId, sellingPointLayoutVersion } = version?.promptSnapshot ?? task.generationParams;
            const layout = SELLING_POINT_LAYOUTS.find(entry => entry.id === sellingPointLayoutId);
            return {
              ...card, taskStatus: task.status, originKind: task.originKind,
              ...(layout && typeof sellingPointLayoutVersion === "number" && {
                sellingPointLayoutId: layout.id, sellingPointLayoutName: layout.name, sellingPointLayoutVersion,
              }),
              categoryCode: task.categoryCode,
              layeredDesign: design ? { headline: design.headline, subheadline: design.subheadline, items: design.items } : null,
              canAudit: !!version?.isCurrent && !version.isFinal && task.originKind === "suite_plan",
              visualAuditPending: !!version && !!pendingVisualAudit(version),
              visualQc: readVisualQcSummary(version?.contextSnapshot.visualQc),
              failedAttemptId: latest?.status === "failed" && latest.provider !== "local" ? latest.id : null,
              errorCode: latest?.status === "failed" ? latest.errorCode : null,
              errorMessage: latest?.status === "failed" ? latest.errorMessage : null,
            };
          });
    let pipeline = latestPipeline;
    if (
      pipeline &&
      (pipeline.status === "partial_failed" || pipeline.status === "failed") &&
      cards.length > 0 &&
      cards.every((card) => card.sourceRole !== "pending")
    ) {
      const convergedAt = now();
      const updated = await pipelineRepository.updateRun(pipeline.id, {
        status: "completed",
        currentPhase: "done",
        errorCode: null,
        errorMessage: null,
        updatedAt: convergedAt,
        completedAt: pipeline.completedAt ?? convergedAt,
      });
      pipeline = updated ?? {
        ...pipeline,
        status: "completed",
        currentPhase: "done",
        errorCode: null,
        errorMessage: null,
        updatedAt: convergedAt,
        completedAt: pipeline.completedAt ?? convergedAt,
      };
    }
    const otherLimit =
      pipeline?.config && typeof pipeline.config === "object"
        ? pipeline.config.mode === "smart"
          ? SMART_SUITE_STRUCTURE_PRESET.detail_image_count_max
          : pipeline.config.counts && typeof pipeline.config.counts === "object"
            ? Number((pipeline.config.counts as Record<string, unknown>).other ?? 0)
            : 0
        : 0;
    const otherCodes = new Set<string>(SUITE_CATEGORY_GROUPS.other.categories as readonly string[]);
    const actualOther =
      snapshot?.structure && isStructurePlanV2(snapshot.structure)
        ? snapshot.structure.categoryAllocations
            .filter((item) => otherCodes.has(item.category) && item.count > 0)
            .reduce((sum, item) => sum + item.count, 0)
        : 0;
    // Materialized plans already contain the frozen category results. Avoid
    // loading every prompt and reference again while the images are polling.
    const frozen = snapshot?.categoryOutputs && Object.keys(snapshot.categoryOutputs).length
      ? Object.values(snapshot.categoryOutputs) : undefined;
    const sourceId = snapshot?.requestSummary.sourceSnapshotId ?? snapshot?.id;
    const live = suite.origin === "suite_studio" && !frozen && typeof sourceId === "string"
      ? await deps.categoryPromptRepository.listRequests(sourceId) : [];
    const latest = new Map(live.filter(request => request.suiteId === suite.id)
      .map(request => [request.categoryCode, request]));
    const rows = frozen ?? [...latest.values()];
    const categoryProgress = {
      total: snapshot?.structure && isStructurePlanV2(snapshot.structure)
        ? [snapshot.structure.mainAllocation, ...snapshot.structure.categoryAllocations].filter(item => item.count > 0).length : 0,
      completed: rows.filter(row => row.status === "succeeded").length,
      failed: rows.filter(row => row.status === "failed").length,
      activeCategories: [...latest.values()].filter(row => row.status === "running" && row.responseSummary?.active).map(row => row.categoryCode),
    };
    const planning =
      snapshot?.structure && isStructurePlanV2(snapshot.structure)
        ? {
            snapshot: planSnapshotView(snapshot),
            notGeneratedReasons:
              cards.length > 0 && actualOther < otherLimit
                ? snapshot.structure.categoryAllocations
                    .filter((item) => otherCodes.has(item.category) && item.count === 0 && item.missingFacts.length > 0)
                    .map((item) => ({ category: item.category, reasons: item.missingFacts }))
                : [],
          }
        : { snapshot: snapshot ? planSnapshotView(snapshot) : null, notGeneratedReasons: [] };
    const total = cards.length || (isReplica && tasks.length === 0 ? replicaReferences.length : 0);
    const done = cards.filter((card) => card.sourceRole !== "pending").length;
    const listingCopy = (pipeline && await listingRepository.summary(pipeline.id))
      ?? await listingRepository.findLatestBySuiteId(suite.id);
    return ok({
      suite,
      pipeline: isAplus ? publicAplusRun(pipeline) : pipeline,
      listingCopy,
      inputImages,
      planning: suite.origin === "suite_studio" ? { ...planning, categoryProgress } : planning,
      cards,
      progress: { total, completed: done, percent: total ? Math.round((done / total) * 100) : 0 },
      batches,
      ...(isAplus ? aplusPlanningView(pipeline) : {}),
      ...(isReplica
        ? {
            styleSketch,
            productCardSnapshot: readProductCardSnapshot(pipeline?.config?.productCardSnapshot),
            replicaReferences: replicaReferences.map((ref) => ({
              ...ref,
              thumbnailPreviewUrl: buildReplicaReferencePreviewUrl(suite.id, ref.id, "thumbnail"),
              originalPreviewUrl: buildReplicaReferencePreviewUrl(suite.id, ref.id, "original"),
            })),
            replicaProducts,
          }
        : {}),
    });
  }

  async function getFeed(queryString?: string) {
    const query = new URLSearchParams(queryString ?? "");
    const rawLimit = query.get("limit");
    const parsedLimit = rawLimit !== null && rawLimit.trim() !== "" ? Number(rawLimit) : 10;
    const limit = Math.min(100, Math.max(1, Number.isFinite(parsedLimit) ? parsedLimit : 10));
    const rawOffset = query.get("offset");
    const parsedOffset = rawOffset !== null && rawOffset.trim() !== "" ? Number(rawOffset) : 0;
    const offset = Math.max(0, Number.isFinite(parsedOffset) ? parsedOffset : 0);
    const rawOrigin = query.get("origin")?.trim();
    const originFilter = rawOrigin || "suite_studio";
    if (originFilter !== "suite_studio" && originFilter !== "canvas" && originFilter !== "replica" && originFilter !== "aplus" && originFilter !== "viral_video") {
      return fail("INVALID_SUITE_ORIGIN", 400);
    }
    const keyword = (query.get("keyword") ?? "").trim().toLowerCase();
    const suites = await deps.repository.listSuites();
    const eligible: Array<{
      suite: (typeof suites)[number];
      pipeline: SuitePipelineRun | null;
      video?: ViralFeedSummary;
      activeTasks: SuiteTask[];
      totalTasks: number;
    }> = [];
    for (const suite of suites) {
      if ((suite.origin ?? "suite_studio") !== originFilter) continue;
      if (originFilter === "viral_video") {
        const [pipeline, video] = await Promise.all([
          pipelineRepository.getLatestRun(suite.id), deps.viralVideoRepository.getFeedSummary(suite.id),
        ]);
        if ((pipeline || video.titles.length) && [suite.name, ...video.titles].some(title => title.toLowerCase().includes(keyword))) {
          eligible.push({ suite, pipeline, video, activeTasks: [], totalTasks: video.titles.length });
        }
        continue;
      }
      const [pipeline, tasks] = await Promise.all([
        pipelineRepository.getLatestRun(suite.id),
        deps.taskRepository?.listTasks(suite.id) ?? Promise.resolve([]),
      ]);
      const active = tasks.filter((task) => task.status !== "archived");
      if (!pipeline && !active.length) continue;
      if (
        keyword &&
        !suite.name.toLowerCase().includes(keyword) &&
        !active.some((task) => task.title.toLowerCase().includes(keyword))
      ) {
        continue;
      }
      eligible.push({ suite, pipeline, activeTasks: active, totalTasks: tasks.length });
    }
    const toIso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));
    eligible.sort((a, b) => toIso(b.suite.createdAt).localeCompare(toIso(a.suite.createdAt)));
    const page = eligible.slice(offset, offset + limit).map(({ suite, pipeline, activeTasks, totalTasks, video }) => ({
      suite, video,
      pipeline,
      activeTasks,
      totalTasks,
      ordered: [...activeTasks].sort((a, b) => (a.sortOrder ?? a.ordinal) - (b.sortOrder ?? b.ordinal)),
    }));
    const candidateTaskIds: string[] = [];
    for (const entry of page) {
      for (const task of entry.ordered) {
        if (task.status === "pending" || task.status === "incomplete") continue;
        candidateTaskIds.push(task.id);
      }
    }
    const previewByTaskId =
      deps.taskRepository && candidateTaskIds.length
        ? await deps.taskRepository.listPreviewVersionsByTaskIds(candidateTaskIds)
        : new Map<string, { taskId: string; versionId: string; previewUrl: string }>();

    const items = page.map(({ suite, pipeline, activeTasks, totalTasks, ordered, video }) => {
      if (video) {
        const cover = video.coverKey ? `/api/suites/${suite.id}/video-cover` : null;
        return { suite, pipeline, card: null, thumbnails: cover ? [cover] : [], taskCount: totalTasks, completedCount: video.completedCount };
      }
      const thumbnails: string[] = [];
      let card: { taskId: string; previewUrl: string; title: string } | null = null;
      for (const [index, task] of ordered.entries()) {
        if (task.status === "pending" || task.status === "incomplete") continue;
        const picked = previewByTaskId.get(task.id);
        if (!picked?.previewUrl) continue;
        if (index === 0) {
          card = { taskId: task.id, previewUrl: picked.previewUrl, title: task.title };
        }
        if (thumbnails.length < 4) {
          thumbnails.push(picked.previewUrl);
        }
        if (thumbnails.length >= 4) break;
      }
      const rawRefCount = Number(pipeline?.config?.referenceCount ?? 0);
      const fallbackReplicaCount =
        (suite.origin ?? "suite_studio") === "replica" &&
        totalTasks === 0 &&
        Number.isFinite(rawRefCount) &&
        rawRefCount > 0
          ? Math.trunc(rawRefCount)
          : 0;
      return {
        suite,
        pipeline: suite.origin === "aplus" ? publicAplusRun(pipeline) : pipeline,
        card,
        thumbnails,
        taskCount: activeTasks.length || fallbackReplicaCount,
      };
    });
    return ok({ items, total: eligible.length, limit, offset });
  }

  return { startRun, cloneDraft, resumeRun, getStudioState, getFeed };
}
