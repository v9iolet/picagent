import { SELLING_POINT_LAYOUTS, type SellingPointLayout } from "@picagent/shared/selling-point-layouts";
import type { TaskRelayout } from "@picagent/shared/creation-schemas";
import { generateSuiteLayoutGuide, layoutRatio, layoutRenderSettings } from "./suite-layout-guide.js";
import { backgroundPrompt, confirmedCopy, designPalette, imageHash } from "./suite-layered-compositor.js";
import { compositeBackground, relayoutTask, type LayeredPlan } from "./suite-layout-tasks.js";
import { isProductImageRole } from "../product-image-role.js";
import { UnrecoverableError } from "bullmq";
import { retryImageRequest, studioJob, type StudioJobs } from "../queue/studio-jobs.js";
import { storeAplusDelivery } from "../aplus/aplus-image.js";
import { errorMessages } from "../api-errors.js";
import { asRecord } from "../api-response.js";
import { isStoredProductImageReference } from "../library-reference-policy.js";
import { IMAGE_QUALITIES, resolveClosestImageSize, resolveImageSize, type ImageQuality } from "@picagent/shared/model-settings";
import { PURE_WHITE_MAIN_IMAGE_REQUIREMENTS } from "@picagent/shared/platform-main-background";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { isVisualQcEnabled } from "../config.js";
import { isStructurePlanV2 } from "../suite-views.js";
import { suiteVisualSnapshot } from "./suite-domain-rules.js";
import type { RedrawMode, SuiteRepairPreset } from "@picagent/shared/suite-repair-presets";
import { sanitizeProductTopology } from "./structure-plan.js";
import { runVisualQcWithRepair } from "./visual-qc.js";
import { processGeneratedImage } from "../image.js";
import { buildReplicaRolePrefix, resolveReplicaCloneLevel } from "../replica/replica-pipeline.js";
import { buildProviderImagePrompt, MAX_SUITE_REFERENCE_IMAGES, resolveSuiteProductImageLimit, stripSuiteMultiImageRolePrefix } from "../suite-task-prompt.js";
import { applyStyleOverrideToPrompt } from "@picagent/shared/workbench-delivery";
import { declareImageEditInputs, imageEditProductInputs } from "../image-editor.js";
import type {
  ImageProvider,
  ProductTopology,
  PlanSnapshot,
  SuiteTask,
  TaskGenerationAttempt,
  TaskGenerationBatch,
  TaskImageVersion,
  TaskResultSlot,
  SuitePipelineRun,
  ReverseRepository,
  PipelineRepository,
  ReplicaRepository,
} from "../types.js";
import type { StudioDependencies } from "../app-dependencies.js";
import type { createModelResolvers } from "./model-resolvers.js";

function extensionForImageMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  return "png";
}

function taskVersionProductInputs(version: TaskImageVersion, versions: TaskImageVersion[]) {
  const products = imageEditProductInputs(version.contextSnapshot.inputImages);
  // Older single-card generations recorded their preceding output as the sole product input.
  if (products.length === 1 && Array.isArray(version.contextSnapshot.inputImages) && version.contextSnapshot.inputImages.length === 1) {
    const preceding = versions.find((item) => item.objectKey === products[0].objectKey && item.versionNumber < version.versionNumber);
    if (preceding) return taskVersionProductInputs(preceding, versions);
  }
  return products;
}

interface TaskGenerationServices {
  jobs: StudioJobs;
  resolveVision: ReturnType<typeof createModelResolvers>["resolveVision"];
  resolveImage: ReturnType<typeof createModelResolvers>["resolveImage"];
  clearReplicaCardFinalLocks(task: SuiteTask): Promise<void>;
  pipelineRepository: PipelineRepository;
  reverseRepository: ReverseRepository;
  replicaRepository: ReplicaRepository;
}

export function createTaskGeneration(deps: StudioDependencies, {
  jobs, resolveImage, resolveVision, clearReplicaCardFinalLocks, pipelineRepository, reverseRepository, replicaRepository,
}: TaskGenerationServices) {
  const createTaskBatch = async (
    suiteId: string, tasks: SuiteTask[], kind: "batch" | "single" | "retry", idempotencyKey: string,
    options: {
      failedAttempt?: TaskGenerationAttempt;
      relayout?: TaskRelayout;
      currentVersionId?: string;
      editSource?: { version: TaskImageVersion; versions: TaskImageVersion[]; promptSuffix: string };
      singleTaskPrompt?: string;
      redrawMode?: RedrawMode;
      repairPreset?: SuiteRepairPreset;
    } = {},
  ) => {
    const { failedAttempt, editSource, singleTaskPrompt, redrawMode, repairPreset } = options;
    const fromOriginal = redrawMode === "from_original";
    if (failedAttempt?.provider === "local") throw new Error("INVALID_TASK_ATTEMPT");
    const redraw = { ...(redrawMode && { redrawMode }), ...(repairPreset && { repairPreset }) };
    if (!deps.taskRepository) throw new Error("TASK_REPOSITORY_NOT_CONFIGURED");
    const existing = (await deps.taskRepository.listBatches(suiteId)).find((batch) => batch.idempotencyKey === idempotencyKey);
    if (existing) return { batch: existing, duplicate: true };
    if (failedAttempt && (failedAttempt.contextSnapshot.sourceRevision ?? 0) !== (tasks[0].sourceRevision ?? 0)) {
      throw new Error("TASK_RETRY_INPUT_CHANGED");
    }
    const { provider, model, channel, imageOptions } = await resolveImage();
    if (deps.modelSettings && !provider) throw new Error("TASK_IMAGE_PROVIDER_NOT_CONFIGURED");
    const now = new Date().toISOString();
    const checkSuiteImages = isVisualQcEnabled() && !failedAttempt && !editSource && !fromOriginal && tasks.some(task => task.originKind === "suite_plan");
    const [suiteForStyle, latestPlanSnapshot, pipeline] = await Promise.all([
      deps.repository.getSuite(suiteId),
      deps.planRepository ? deps.planRepository.getLatestSnapshot(suiteId) : Promise.resolve(null),
      checkSuiteImages ? pipelineRepository.getLatestRun(suiteId) : null,
    ]);
    const activeStyleOverride = suiteForStyle?.styleOverride?.trim() || null;
    const planTemplateVersionId = latestPlanSnapshot?.templateVersionId ?? null;
    const batch: TaskGenerationBatch = { id: randomUUID(), suiteId, kind, requestedCount: tasks.length, taskIds: tasks.map((task) => task.id), status: "running", idempotencyKey, createdAt: now, startedAt: now, finishedAt: null };
    const slots: TaskResultSlot[] = tasks.map((task, index) => ({ id: randomUUID(), batchId: batch.id, taskId: task.id, slotOrdinal: index + 1, retryOfSlotId: failedAttempt?.slotId ?? null, status: "generating", selectedVersionId: null, createdAt: now, completedAt: null }));
    const attempts: TaskGenerationAttempt[] = [];
    let relayoutParams: SuiteTask["generationParams"] | undefined;
    let updatedPrompt = singleTaskPrompt;
    const taskPlans = new Map<string, PlanSnapshot | null>();
    if (latestPlanSnapshot) taskPlans.set(latestPlanSnapshot.id, latestPlanSnapshot);
    for (const [index, originalTask] of tasks.entries()) {
      let task = originalTask;
      if (task.planSnapshotId && deps.planRepository && !taskPlans.has(task.planSnapshotId))
        taskPlans.set(task.planSnapshotId, await deps.planRepository.getSnapshot(task.planSnapshotId));
      const taskPlan = task.planSnapshotId ? taskPlans.get(task.planSnapshotId) : null;
      const planItem = taskPlan?.items.find(item => item.id === task.planItemId);
      const lineage: Record<string, unknown> = {};
      if (options.relayout) {
        const history = await deps.taskRepository.listTaskVersions(task.id);
        const current = history.versions.find(version => version.isCurrent);
        task = relayoutTask(task, options.relayout, planItem, current);
        updatedPrompt = task.promptDraft;
        relayoutParams = task.generationParams;
        Object.assign(lineage, { tool: "relayout", sourceTaskId: task.id, sourceVersionId: current?.id, parentVersionId: current?.id });
      }
      const providerName = channel ? "openai-compatible-image" : provider ? "image-provider" : "unconfigured";
      const generationParams = task.generationParams ?? {};
      const isAplusTask = task.originKind === "aplus";
      const aplusRequestSize = isAplusTask && typeof generationParams.requestSize === "string" ? generationParams.requestSize : null;
      const aplusSizeFields = isAplusTask ? {
        ratio: generationParams.ratio,
        generatedSize: generationParams.generatedSize,
      } : {};
      if (failedAttempt) {
        attempts.push({
          ...failedAttempt, id: randomUUID(), slotId: slots[index].id, attemptNo: 1,
          provider: providerName, model, contextSnapshot: { ...failedAttempt.contextSnapshot, channel, model },
          status: "running", errorCode: null, errorMessage: null, externalRequestId: null, startedAt: now, finishedAt: null,
        });
        continue;
      }
      if (editSource?.version.taskId === task.id) {
        const { version, versions } = editSource;
        const { visualQc: _previousQc, layeredDesign: _design, layeredPlan: _layers, layeredValidation: _validation,
          layoutRenderMode: _render, layoutGuideSha256: _guide, parentVersionId: _parent, redrawMode: _oldMode, repairPreset: _oldPreset, ...sourceContext } = version.contextSnapshot;
        const { repairedProviderPrompt: _previousRepair, layoutRenderMode: _oldRender, layoutGuideSha256: _oldGuide,
          parentVersionId: _oldParent, redrawMode: _mode, repairPreset: _preset, ...sourcePrompt } = version.promptSnapshot;
        const attachedInputs = taskVersionProductInputs(version, versions);
        const inputImages = [
          { objectKey: version.objectKey, role: "source", filename: `source.${extensionForImageMime(version.mimeType)}` },
          ...attachedInputs.map((input, i) => ({ ...input, filename: `product-${i + 1}` })),
        ];
        const frozenPrompt = String(version.promptSnapshot.finalPrompt ?? version.promptSnapshot.prompt ?? "");
        const finalPrompt = declareImageEditInputs(frozenPrompt + editSource.promptSuffix, attachedInputs);
        const originalProviderPrompt = _design || _layers ? buildProviderImagePrompt(frozenPrompt)
          : stripSuiteMultiImageRolePrefix(String(version.promptSnapshot.providerPrompt ?? frozenPrompt));
        const providerPrompt = declareImageEditInputs(originalProviderPrompt + editSource.promptSuffix, attachedInputs);
        const stored = await deps.storage.get(version.objectKey);
        if (!stored) throw new Error("TASK_INVALID_SOURCE");
        const { width, height } = await sharp(stored.bytes).metadata();
        attempts.push({
          id: randomUUID(), slotId: slots[index].id, attemptNo: 1, provider: providerName, model, endpoint: "/v1/images/edits",
          requestSummary: {
            n: 1, imageCount: inputImages.length, inputRoles: inputImages.map((image) => image.role),
            size: aplusRequestSize ?? resolveClosestImageSize(width, height, imageOptions), quality: imageOptions.quality ?? "high",
            ...aplusSizeFields,
          },
          promptSnapshot: { ...sourcePrompt, ...redraw, finalPrompt, providerPrompt, inputImages },
          promptSha256: createHash("sha256").update(finalPrompt).digest("hex"),
          contextSnapshot: {
            ...sourceContext, ...redraw, visualQcEnabled: false, channel, model, suiteTaskId: task.id, sourceRevision: task.sourceRevision ?? 0,
            tool: "regenerate", sourceVersionId: version.id, inputImages, attachedInputs,
          },
          sourceKind: "original", sourceObjectKey: version.objectKey, sourceInputImageId: null,
          sourceBaseVersionId: null, sourceLibraryReferenceId: null, sourceResourceVersionId: null,
          status: "running", errorCode: null, errorMessage: null, externalRequestId: null, startedAt: now, finishedAt: null,
        });
        continue;
      }
      const useOriginalImages = fromOriginal || taskPlan?.requestSummary.useOriginalImages === true;
      const visualSnapshot = task.originKind === "suite_plan" ? suiteVisualSnapshot(taskPlan?.structure) : {};
      let sourceKind: "base" | "original" | "library" = "original"; let sourceObjectKey = ""; let sourceBaseVersionId: string | null = null; let sourceInputImageId: string | null = null; let sourceLibraryReferenceId: string | null = null; let sourceResourceVersionId: string | null = null;
      const materialRefs = !fromOriginal && Array.isArray(generationParams.productMaterialRefs) ? generationParams.productMaterialRefs.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").slice(0, 3) : [];
      const inputImages: Array<{ mimeType: string; filename: string; role: string; objectKey: string; resourceId?: string; resourceVersionId?: string; libraryReferenceId?: string }> = [];
      const currentTaskVersionId = options.currentVersionId;
      const suiteGeneration = task.originKind === "suite_plan" && suiteForStyle?.origin !== "canvas" && !currentTaskVersionId;
      const visualQcEnabled = suiteGeneration && checkSuiteImages && pipeline?.config.visualQc === true && generationParams.visualQc !== false;
      const referenceIds = new Set([task.sourceInputImageId, ...(task.referenceImageIds ?? [])]);
      const plannedTopology = suiteGeneration && taskPlan && isStructurePlanV2(taskPlan.structure)
        ? sanitizeProductTopology(taskPlan.structure.productTopology, taskPlan.inputImageIds.filter(id => referenceIds.has(id)))
        : undefined;
      const shotLimit = suiteGeneration
        ? resolveSuiteProductImageLimit(task.categoryCode, {
            productTopology: plannedTopology, prompt: task.promptDraft,
            sellingPointLayoutId: typeof generationParams.sellingPointLayoutId === "string" ? generationParams.sellingPointLayoutId : undefined,
          })
        : MAX_SUITE_REFERENCE_IMAGES;
      const productLimit = suiteGeneration ? Math.min(shotLimit, provider?.maxReferenceImages ?? shotLimit) : shotLimit;
      const usedImageIds: string[] = [];
      const isReplicaTask = task.originKind === "replica";
      const aplusPromptMeta = isAplusTask ? asRecord(generationParams.aplusPromptSnapshot) : null;
      const replicaPromptMeta = isReplicaTask ? asRecord(generationParams.replicaPromptSnapshot) : null;
      const replicaCloneLevel = isReplicaTask ? resolveReplicaCloneLevel(generationParams) : "high";
      let replicaProductCount = 0;

      if (isAplusTask) {
        for (const imageId of task.referenceImageIds ?? []) {
          const original = await deps.repository.getInputImage(suiteId, imageId);
          if (!original) throw new Error("TASK_INVALID_SOURCE");
          inputImages.push({
            mimeType: original.mimeType,
            filename: `product-${inputImages.length + 1}.${extensionForImageMime(original.mimeType)}`,
            role: "product",
            objectKey: original.originalObjectKey,
          });
        }
        if (!inputImages.length) throw new Error("TASK_INVALID_SOURCE");
        sourceObjectKey = inputImages[0].objectKey;
        sourceInputImageId = task.sourceInputImageId;
      } else if (isReplicaTask) {
        const replicaProducts = await replicaRepository.listProductImages(suiteId);
        replicaProductCount = replicaProducts.length;
        for (const [productIndex, product] of replicaProducts.entries()) {
          const mimeType = product.mimeType ?? (await deps.storage.get(product.objectKey))?.contentType;
          if (!mimeType) throw new Error("TASK_INVALID_SOURCE");
          const fallbackFilename = `product-${productIndex + 1}.${extensionForImageMime(mimeType)}`;
          const resolvedFilename =
            product.sourceKind === "upload" && product.filename && /\.(png|jpe?g|webp)$/i.test(product.filename)
              ? product.filename
              : fallbackFilename;
          inputImages.push({
            mimeType,
            filename: resolvedFilename,
            role: productIndex === 0 ? "product_primary" : "product_detail",
            objectKey: product.objectKey,
            resourceId: product.libraryResourceId ?? undefined,
            resourceVersionId: product.resourceVersionId ?? undefined,
          });
        }
        const firstProduct = replicaProducts[0];
        if (firstProduct) {
          sourceKind = firstProduct.sourceKind === "library" ? "library" : "original";
          sourceObjectKey = firstProduct.objectKey;
          sourceResourceVersionId = firstProduct.resourceVersionId ?? null;
        }
      } else {
        if (!currentTaskVersionId && materialRefs.length && deps.libraryRepository) {
          const references = await deps.libraryRepository.listReferences(suiteId, "task", task.id);
          for (const [materialIndex, material] of materialRefs.slice(0, productLimit).entries()) {
            const referenceId = typeof material.libraryReferenceId === "string" ? material.libraryReferenceId : "";
            const reference = references.find((item) => item.id === referenceId);
            const source = reference?.snapshot.source as Record<string, unknown> | undefined;
            if (!reference || !isStoredProductImageReference(reference) || typeof source?.objectKey !== "string") throw new Error("TASK_INVALID_SOURCE");
            const stored = await deps.storage.get(source.objectKey);
            if (!stored) throw new Error("TASK_INVALID_SOURCE");
            inputImages.push({ mimeType: stored.contentType, filename: `product-${materialIndex + 1}.png`, role: materialIndex === 0 ? "product_primary" : "product_detail", objectKey: source.objectKey, resourceId: reference.resourceId, resourceVersionId: reference.resourceVersionId, libraryReferenceId: reference.id });
          }
          const first = inputImages[0];
          if (first) {
            const reference = references.find((item) => item.id === first.libraryReferenceId);
            sourceKind = "library"; sourceObjectKey = first.objectKey; sourceLibraryReferenceId = first.libraryReferenceId ?? null; sourceResourceVersionId = first.resourceVersionId ?? null;
            sourceBaseVersionId = typeof reference?.snapshot.baseVersionId === "string" ? reference.snapshot.baseVersionId : null;
          }
        }
        let sourceMimeType: string | undefined;
        if (currentTaskVersionId) {
          const history = await deps.taskRepository.listTaskVersions(task.id);
          const current = history.versions.find((version) => version.id === currentTaskVersionId && version.isCurrent);
          if (!current) throw new Error("TASK_CURRENT_VERSION_NOT_FOUND");
          sourceKind = "original";
          sourceObjectKey = current.objectKey;
          sourceMimeType = current.mimeType;
          sourceBaseVersionId = null;
          sourceInputImageId = task.sourceInputImageId;
        } else if (!fromOriginal && !inputImages.length && task.sourceLibraryReferenceId && deps.libraryRepository) {
          const reference = (await deps.libraryRepository.listReferences(suiteId, "task", task.id)).find((item) => item.id === task.sourceLibraryReferenceId);
          const source = reference?.snapshot.source as Record<string, unknown> | undefined;
          if (!reference || !isStoredProductImageReference(reference) || typeof source?.objectKey !== "string") throw new Error("TASK_INVALID_SOURCE");
          sourceKind = "library"; sourceObjectKey = source.objectKey; sourceLibraryReferenceId = reference.id; sourceResourceVersionId = reference.resourceVersionId;
          sourceBaseVersionId = typeof reference.snapshot.baseVersionId === "string" ? reference.snapshot.baseVersionId : null;
        } else if (!inputImages.length) {
          const primaryId = task.sourceInputImageId ?? (fromOriginal ? task.referenceImageIds?.[0] : undefined);
          if (!primaryId) throw new Error("TASK_INVALID_SOURCE");
          const multiImage = (fromOriginal || !task.sourceLibraryReferenceId) && task.originKind !== "reverse_import" && provider?.supportsMultipleImages !== false;
          const ids = multiImage
            ? [...new Set([primaryId, ...(task.referenceImageIds ?? [])])].slice(0, productLimit)
            : [primaryId];
          const products: Array<{ objectKey: string; mimeType: string }> = [];
          for (const [position, id] of ids.entries()) {
            const image = await deps.repository.getInputImage(suiteId, id);
            if (!image) {
              if (position === 0) throw new Error("TASK_INVALID_SOURCE");
              continue;
            }
            const base = !useOriginalImages && image.currentBaseVersionId
              ? await deps.repository.getBaseImageVersion(suiteId, image.id, image.currentBaseVersionId)
              : null;
            const objectKey = base?.objectKey ?? image.originalObjectKey;
            const mimeType = base?.mimeType ?? image.mimeType;
            if (position === 0) {
              sourceKind = base ? "base" : "original";
              sourceObjectKey = objectKey;
              sourceBaseVersionId = base?.id ?? null;
              sourceInputImageId = image.id;
              sourceMimeType = mimeType;
            } else {
              const stored = deps.storage.stat ? await deps.storage.stat(objectKey) : await deps.storage.get(objectKey);
              if (!stored) continue;
            }
            usedImageIds.push(image.id);
            products.push({ objectKey, mimeType });
          }
          if (products.length > 1) {
            for (const [i, product] of products.entries()) {
              inputImages.push({
                ...product,
                role: i === 0 ? "product_primary" : "product_detail",
                filename: `product-${i + 1}.${extensionForImageMime(product.mimeType)}`,
              });
            }
          }
        }
        if (!inputImages.length) {
          const mimeType = sourceMimeType ?? (await deps.storage.get(sourceObjectKey))?.contentType ?? "image/png";
          inputImages.push({ mimeType, filename: task.title.replace(/[^\w.-]+/g, "_") + ".png", role: "product", objectKey: sourceObjectKey });
        }
      }

      // Generalized reference image injection for both replica and reverse_import tasks.
      // For replica compose with product images, omit the reference image so the image model
      // redesigns the scene from text while anchoring strictly to the product images.
      let referenceInjection: { objectKey: string; filename: string; role: string; required: boolean } | null = null;
      if (isReplicaTask && (replicaCloneLevel !== "compose" || replicaProductCount === 0)) {
        const refObjectKey =
          task.replicaReferenceObjectKey ||
          (task.replicaReferenceId
            ? (await replicaRepository.getReference(suiteId, task.replicaReferenceId))?.objectKey ?? null
            : null);
        if (!refObjectKey) throw new Error("TASK_INVALID_SOURCE");
        referenceInjection = {
          objectKey: refObjectKey,
          filename: "replica-reference.png",
          role: "replica_reference",
          required: true,
        };
      } else if (task.originKind === "reverse_import" && generationParams.explosiveReferenceEnabled !== false && task.reversePlanId && task.reverseReferenceId) {
        const ref = await reverseRepository.getPlan(task.reversePlanId).then((plan) => plan?.references.find((item) => item.id === task.reverseReferenceId));
        if (ref?.objectKey) {
          referenceInjection = {
            objectKey: ref.objectKey,
            filename: "explosive-reference.png",
            role: "explosive_reference",
            required: false,
          };
        }
      }
      if (referenceInjection) {
        const stored = await deps.storage.get(referenceInjection.objectKey);
        if (!stored) {
          if (referenceInjection.required) throw new Error("TASK_INVALID_SOURCE");
        } else {
          inputImages.push({
            mimeType: stored.contentType,
            filename: referenceInjection.filename,
            role: referenceInjection.role,
            objectKey: referenceInjection.objectKey,
          });
          if (!sourceObjectKey) {
            sourceKind = "original";
            sourceObjectKey = referenceInjection.objectKey;
          }
        }
      }

      const productTopology = plannedTopology && usedImageIds.length
        ? sanitizeProductTopology(plannedTopology, usedImageIds)
        : undefined;
      const isSuiteTask = task.originKind !== "reverse_import" && !isReplicaTask && !isAplusTask;
      const shouldApplyStyleOverride = Boolean(activeStyleOverride) && isSuiteTask;
      const replicaRolePrefix = isReplicaTask ? buildReplicaRolePrefix(replicaProductCount, replicaCloneLevel) : null;
      const finalPrompt = isReplicaTask
        ? (task.promptDraft.startsWith(replicaRolePrefix!) ? task.promptDraft : `${replicaRolePrefix}\n${task.promptDraft}`)
        : (shouldApplyStyleOverride ? applyStyleOverrideToPrompt(task.promptDraft, activeStyleOverride) : task.promptDraft);
      const pureWhiteMain =
        !isReplicaTask &&
        task.categoryCode === "main" &&
        (taskPlan?.dynamicInput.main_image_background === "pure_white_required" ||
          finalPrompt.includes(PURE_WHITE_MAIN_IMAGE_REQUIREMENTS));
      const layout: SellingPointLayout | undefined = suiteGeneration && !pureWhiteMain && task.imageType !== "main"
        && (task.categoryCode === "feature_benefit" || task.categoryCode === "material_detail" || !task.categoryCode)
        ? SELLING_POINT_LAYOUTS.find(entry => entry.id === generationParams.sellingPointLayoutId) : undefined;
      const { sellingPointLayoutId, sellingPointLayoutVersion } = generationParams;
      const layoutBinding: Record<string, unknown> = {
        ...lineage,
        ...(typeof sellingPointLayoutId === "string" && typeof sellingPointLayoutVersion === "number" &&
          { sellingPointLayoutId, sellingPointLayoutVersion }),
      };
      const ratio = typeof generationParams.ratio === "string" ? generationParams.ratio
        : layout && typeof generationParams.aspectRatio === "string" ? generationParams.aspectRatio
        : task.imageType === "main" ? "1:1" : "3:4";
      let layeredPlan: LayeredPlan | undefined;
      if (layout) {
        const settings = layoutRenderSettings(layout, generationParams.layoutRenderMode, provider, inputImages.length);
        Object.assign(layoutBinding, settings, { sellingPointLayoutId: layout.id, sellingPointLayoutVersion: layout.version });
        if (settings.layoutRenderMode !== "text_only") {
          const guide = await generateSuiteLayoutGuide(layout.id, ratio);
          const objectKey = `suites/${suiteId}/layout-guides/${guide.sha256}.png`;
          await deps.storage.put({ key: objectKey, bytes: guide.bytes, contentType: guide.mimeType });
          inputImages.push({ role: "layout_reference", filename: "layout-guide.png", mimeType: guide.mimeType, objectKey });
          layoutBinding.layoutGuideSha256 = guide.sha256;
        }
        if (settings.layoutRenderMode === "layered_composite") {
          const copy = confirmedCopy(generationParams.textContent ?? planItem?.textContent, layout);
          const needsZoom = layout.variants[layoutRatio(ratio)].zoomBox;
          const zoomSource = needsZoom && sourceInputImageId ? await deps.repository.getInputImage(suiteId, sourceInputImageId) : null;
          if (!copy || planItem?.allowsTextOverlay === "no" || generationParams.textOverlayMode === "none" || (needsZoom && !zoomSource)) {
            layoutBinding.layoutRenderMode = "visual_guide";
            layoutBinding.layeredFallbackReason = needsZoom && !zoomSource ? "missing_zoom_source" : "no_usable_copy";
          } else {
            layeredPlan = {
              ...copy, layoutId: layout.id, layoutVersion: layout.version, ratio,
              palette: designPalette(visualSnapshot.stylePalette ?? generationParams.stylePalette),
              ...(zoomSource && { zoomSourceKey: zoomSource.originalObjectKey }),
            };
          }
        }
      }
      const inputSnapshot = inputImages.map((item) => ({ role: item.role, filename: item.filename, mimeType: item.mimeType, resourceId: item.resourceId ?? null, resourceVersionId: item.resourceVersionId ?? null, libraryReferenceId: item.libraryReferenceId ?? null, objectKey: item.objectKey }));
      const body = layeredPlan && layout ? backgroundPrompt(buildProviderImagePrompt(finalPrompt), layout, layeredPlan.ratio, layeredPlan) : finalPrompt;
      const providerPrompt = buildProviderImagePrompt(body, {
        categoryCode: isReplicaTask ? null : (task.categoryCode ?? null),
        pureWhiteMain,
        inputRoles: isSuiteTask ? inputImages.map(image => image.role) : undefined,
      });
      const effectiveGlobalStyleCard = shouldApplyStyleOverride
        ? { ...(task.globalStyleCard ?? {}), promptPrefix: activeStyleOverride, overridden: true }
        : (task.globalStyleCard ?? {});
      const categoryTemplateVersionId = planItem?.categoryTemplateVersionId ?? planItem?.suggestedParams?.categoryTemplateVersionId;
      const categoryRequestId = planItem?.categoryRequestId ?? planItem?.suggestedParams?.categoryRequestId;
      const categorySource = typeof categoryTemplateVersionId === "string" && typeof categoryRequestId === "string"
        ? { categoryTemplateVersionId, categoryRequestId } : {};
      const effectiveTemplateVersionId =
        (typeof aplusPromptMeta?.templateVersionId === "string" ? aplusPromptMeta.templateVersionId : null) ??
        (typeof replicaPromptMeta?.templateVersionId === "string" ? replicaPromptMeta.templateVersionId : null) ??
        categorySource.categoryTemplateVersionId ?? taskPlan?.templateVersionId ?? planTemplateVersionId;
      const effectivePromptSha256 =
        isReplicaTask || shouldApplyStyleOverride
          ? createHash("sha256").update(finalPrompt).digest("hex")
          : (task.promptSha256 ?? createHash("sha256").update(finalPrompt).digest("hex"));
      const replicaFrozenFields = isReplicaTask
        ? {
            sharedStyle: replicaPromptMeta?.sharedStyle ?? null,
            copy: Array.isArray(replicaPromptMeta?.copy) ? replicaPromptMeta.copy : [],
            visualStructure:
              replicaPromptMeta?.visualStructure && typeof replicaPromptMeta.visualStructure === "object"
                ? replicaPromptMeta.visualStructure
                : {},
            cloneLevel: replicaPromptMeta?.cloneLevel ?? generationParams.cloneLevel ?? replicaCloneLevel,
            sceneType: replicaPromptMeta?.sceneType ?? generationParams.sceneType ?? null,
            language: replicaPromptMeta?.language ?? generationParams.language ?? null,
            replicaReferenceId: task.replicaReferenceId ?? null,
            styleSketch: replicaProductCount === 0,
          }
        : {};
      const aplusFrozenFields = isAplusTask ? {
        ...aplusPromptMeta, moduleCode: task.moduleCode, sizePreset: task.sizePreset, sortOrder: task.sortOrder,
      } : {};
      const size = aplusRequestSize ?? resolveImageSize(
        typeof generationParams.size === "string" ? generationParams.size : "1K",
        ratio,
        imageOptions.sizeMode,
      );
      const styleOverride = shouldApplyStyleOverride ? activeStyleOverride : null;
      const requestedQuality = generationParams.quality ?? imageOptions.quality ?? "high";
      const quality = IMAGE_QUALITIES.find(value => value === requestedQuality) ?? imageOptions.quality ?? "high";
      attempts.push({
        id: randomUUID(), slotId: slots[index].id, attemptNo: 1, provider: providerName, model, endpoint: "/v1/images/edits",
        requestSummary: {
          n: 1, imageCount: inputImages.length, inputRoles: inputImages.map((item) => item.role),
          size, quality, ...aplusSizeFields,
        },
        promptSnapshot: {
          ...visualSnapshot, ...redraw,
          prompt: task.promptDraft, promptRevision: task.promptRevision, planSnapshotId: task.planSnapshotId,
          planItemId: task.planItemId, templateVersionId: effectiveTemplateVersionId, ...categorySource, ...layoutBinding,
          reversePromptVersionId: task.reversePromptVersionId ?? null, categoryCode: task.categoryCode ?? null,
          referenceImageIds: task.referenceImageIds ?? [], factRefs: task.factRefs ?? [],
          globalStyleCard: effectiveGlobalStyleCard, styleOverride, ...replicaFrozenFields, ...aplusFrozenFields,
          finalPrompt, providerPrompt, generationParams, productMaterialRefs: materialRefs,
          explosiveReferenceEnabled: generationParams.explosiveReferenceEnabled !== false, inputImages: inputSnapshot,
        },
        promptSha256: effectivePromptSha256,
        contextSnapshot: {
          channel, model, suiteTaskId: task.id, planSnapshotId: task.planSnapshotId, planItemId: task.planItemId,
          templateVersionId: effectiveTemplateVersionId, ...categorySource, ...layoutBinding, reversePlanId: task.reversePlanId ?? null,
          reverseReferenceId: task.reverseReferenceId ?? null, replicaReferenceId: task.replicaReferenceId ?? null,
          sourceRevision: task.sourceRevision ?? 0, imageType: task.imageType, categoryCode: task.categoryCode ?? null,
          globalStyleCard: effectiveGlobalStyleCard, styleOverride, visualQcEnabled,
          ...visualSnapshot, ...redraw,
          ...(productTopology && { productTopology }), ...(layeredPlan && { layeredPlan }),
          inputImages: inputImages.map(({ objectKey, mimeType, filename, role }) => ({ objectKey, mimeType, filename, role })),
        },
        sourceKind, sourceObjectKey, sourceInputImageId, sourceBaseVersionId, sourceLibraryReferenceId, sourceResourceVersionId,
        status: "running", errorCode: null, errorMessage: null, externalRequestId: null, startedAt: now, finishedAt: null,
      });
    }
    const reservation = await deps.taskRepository.beginBatch({ batch, slots, attempts, singleTaskParams: relayoutParams }, updatedPrompt);
    if (!reservation.duplicate) {
      try {
        await jobs.queue.enqueueFlow(
          studioJob("llm-plan", "image-settle", batch.id, suiteId),
          attempts.map(attempt => studioJob("image-gen", "task-image", attempt.id, suiteId)),
        );
      } catch {
        await Promise.all(attempts.map(attempt => deps.taskRepository!.failAttempt(
          attempt.id, "PIPELINE_INTERRUPTED", errorMessages.PIPELINE_INTERRUPTED, new Date().toISOString(),
        )));
        // The batch key now points to terminal attempts. Only a manual resume creates a new key.
        throw new UnrecoverableError("PIPELINE_INTERRUPTED");
      }
    }
    return reservation;
  };

  const classifyTaskImageError = (error: unknown) => {
    if (!(error instanceof Error)) return "TASK_IMAGE_PROVIDER_FAILED";
    switch (error.message) {
      case "INVALID_PROVIDER_RESPONSE":
      case "INVALID_GENERATED_IMAGE":
        return "INVALID_GENERATED_IMAGE";
      case "IMAGE_SIZE_UNSUPPORTED":
      case "IMAGE_MASK_UNSUPPORTED":
      case "IMAGE_REFERENCE_LIMIT_EXCEEDED":
        return error.message;
      default:
        return error.message.includes("TIMEOUT") ? "TASK_IMAGE_PROVIDER_TIMEOUT" : "TASK_IMAGE_PROVIDER_FAILED";
    }
  };

  jobs.register("task-image", async ({ jobId, suiteId }, { last }) => {
    if (!jobId || !suiteId || !deps.taskRepository || !await deps.repository.getSuite(suiteId)) throw new Error("INVALID_SUITE_ID");
    const attempt = await deps.taskRepository.getAttempt(jobId);
    if (!attempt || attempt.status !== "running") return;
    const slot = await deps.taskRepository.getSlot(attempt.slotId);
    const task = slot && await deps.taskRepository.getTask(slot.taskId);
    if (!task || task.suiteId !== suiteId || task.id !== attempt.contextSnapshot.suiteTaskId) throw new Error("INVALID_TASK_ATTEMPT");
    const finish = new Date().toISOString();
    let generatedImage = false;
    try {
      if (attempt.provider === "local") return;
      const { channelId } = asRecord(attempt.contextSnapshot.channel);
      const { provider } = await resolveImage(typeof channelId === "string" ? { channelId, modelId: attempt.model } : undefined);
      if (!provider) { await deps.taskRepository.failAttempt(attempt.id, "TASK_IMAGE_PROVIDER_NOT_CONFIGURED", errorMessages.TASK_IMAGE_PROVIDER_NOT_CONFIGURED, finish); return; }
      const source = await deps.storage.get(attempt.sourceObjectKey);
      if (!source) { await deps.taskRepository.failAttempt(attempt.id, "TASK_INVALID_SOURCE", errorMessages.TASK_INVALID_SOURCE, finish); return; }
      const snapshotInputs = Array.isArray(attempt.contextSnapshot.inputImages) ? attempt.contextSnapshot.inputImages as Array<Record<string, unknown>> : [];
      const images = snapshotInputs.length ? (await Promise.all(snapshotInputs.map(async item => {
        const objectKey = typeof item.objectKey === "string" ? item.objectKey : "";
        const stored = objectKey === attempt.sourceObjectKey ? source : objectKey ? await deps.storage.get(objectKey) : null;
        if (stored && item.role === "layout_reference" && imageHash(stored.bytes) !== attempt.contextSnapshot.layoutGuideSha256)
          return null;
        return stored && {
          bytes: stored.bytes, mimeType: stored.contentType,
          filename: String(item.filename ?? "reference.png"), role: String(item.role ?? "reference"),
        };
      }))).filter(item => item !== null) : [{
        bytes: source.bytes, mimeType: source.contentType,
        filename: task.title.replace(/[^\w.-]+/g, "_") + ".png", role: "product",
      }];
      if (snapshotInputs.length && images.length !== snapshotInputs.length) {
        await deps.taskRepository.failAttempt(attempt.id, "TASK_INVALID_SOURCE", errorMessages.TASK_INVALID_SOURCE, finish);
        return;
      }
      if (images.length > 1 && provider.supportsMultipleImages === false) { await deps.taskRepository.failAttempt(attempt.id, "TASK_PROVIDER_MULTI_IMAGE_UNSUPPORTED", "当前图片模型不支持多图输入", finish); return; }
      const frozenQuality = IMAGE_QUALITIES.find((quality) => quality === attempt.requestSummary.quality);
      const quality: ImageQuality = frozenQuality ?? "high";
      const editRequest: Parameters<ImageProvider["edit"]>[0] = { requestId: attempt.id, flow: "suite-task-generation", endpoint: "/v1/images/edits", image: images[0].bytes, imageMimeType: images[0].mimeType, imageFilename: images[0].filename, images, model: attempt.model, prompt: String(attempt.promptSnapshot.providerPrompt ?? attempt.promptSnapshot.finalPrompt), size: String(attempt.requestSummary.size ?? "1K"), quality, n: 1, responseFormat: "b64_json" };
      const generated = await provider.edit(editRequest);
      generatedImage = true;
      if ((await deps.taskRepository.getAttempt(attempt.id))?.status !== "running") return;
      const context = attempt.contextSnapshot;
      const qc = isVisualQcEnabled() && context.visualQcEnabled === true ? await runVisualQcWithRepair({
        resolveVision, referenceImages: images.filter(image => isProductImageRole(image.role)), generatedImage: generated, basePrompt: editRequest.prompt,
        categoryCode: typeof context.categoryCode === "string" ? context.categoryCode : null,
        productTopology: context.productTopology as ProductTopology | undefined,
        redraw: prompt => provider.edit({ ...editRequest, requestId: `${attempt.id}-repair`, prompt }),
      }) : null;
      if (qc && (await deps.taskRepository.getAttempt(attempt.id))?.status !== "running") return;
      let processed = await processGeneratedImage((qc?.selected ?? generated).bytes).catch(error => {
        // An unusable redraw must not invalidate the original image.
        if (!qc?.repairedProviderPrompt) throw error;
        qc.repairedProviderPrompt = undefined;
        qc.visualQc = { ...qc.visualQc, status: "warning", repaired: false, finalIssues: qc.visualQc.initialIssues, skippedReason: "invalid_redraw" };
        return processGeneratedImage(generated.bytes);
      });
      const objectKey = `suites/${task.suiteId}/tasks/${task.id}/versions/${randomUUID()}/final.png`;
      const patch: Record<string, unknown> = qc ? { visualQc: qc.visualQc } : {};
      if (context.layeredPlan) {
        const base = qc?.repairedProviderPrompt ? qc.selected : generated;
        const baseKey = objectKey.replace(/final\.png$/, "background." + extensionForImageMime(base.mimeType));
        await deps.storage.put({ key: baseKey, bytes: base.bytes, contentType: base.mimeType });
        try {
          const composed = await compositeBackground(deps, context.layeredPlan as LayeredPlan, base.bytes, baseKey);
          processed = composed;
          patch.layeredDesign = composed.layeredDesign;
          patch.layeredValidation = composed.validation;
        } catch (error) {
          // Never re-bill a completed generation or publish clipped text.
          patch.baseBackgroundObjectKey = baseKey;
          patch.baseBackgroundSha256 = imageHash(base.bytes);
          patch.layeredValidation = { passed: false };
          patch.layeredFallbackReason = error instanceof Error && /^(text_overflow|empty_slot|unsafe_margin|missing_zoom_source)$/.test(error.message)
            ? error.message : "composition_failed";
        }
      }
      await deps.storage.put({ key: objectKey, bytes: processed.bytes, contentType: processed.mimeType });
      if (task.originKind === "replica") {
        await clearReplicaCardFinalLocks(task);
      }
      const delivery = task.originKind === "aplus" && task.sizePreset
        ? await storeAplusDelivery(deps.storage, task.sizePreset, processed, objectKey)
        : {};
      await deps.taskRepository.completeAttempt({
        attemptId: attempt.id, slotId: attempt.slotId, taskId: task.id, objectKey, processObjectKeys: [],
        sha256: processed.sha256, width: processed.width, height: processed.height, mimeType: processed.mimeType,
        completedAt: new Date().toISOString(), ...delivery,
        contextSnapshotPatch: patch,
        promptSnapshotPatch: qc?.repairedProviderPrompt ? { repairedProviderPrompt: qc.repairedProviderPrompt } : undefined,
      });
    } catch (error) {
      if (!generatedImage && retryImageRequest(error, last)) throw error;
      const code = classifyTaskImageError(error);
      await deps.taskRepository.failAttempt(attempt.id, code, errorMessages[code], new Date().toISOString());
      throw new UnrecoverableError(code);
    }
  }, "image-gen");

  // Every batch (including a manual redraw) has a parent. The last parent to
  // observe all cards terminal wins the conditional pipeline update.
  async function settleImages(run: SuitePipelineRun, tasks: SuiteTask[]) {
    if (!deps.taskRepository || !tasks.length) return;
    const histories = await Promise.all(tasks.map(task => deps.taskRepository!.listTaskVersions(task.id)));
    const missing = histories.filter(history => !history.versions.some(version => version.isCurrent));
    if (missing.some(history => !history.attempts.length || history.attempts.some(a => a.status === "running"))) return;
    if (run.status !== "running") {
      if (missing.length && run.errorCode === "PIPELINE_INTERRUPTED") return;
      const recovered = run.status === "failed" && missing.length < tasks.length;
      const completed = run.status === "partial_failed" && !missing.length;
      if (!recovered && !completed) return;
    }
    const failure = missing.map(h => h.attempts.filter(a => a.status === "failed").at(-1)).find(Boolean);
    const completedAt = new Date().toISOString();
    await pipelineRepository.updateRun(run.id, {
      status: !missing.length ? "completed" : missing.length < tasks.length ? "partial_failed" : "failed",
      currentPhase: missing.length && tasks[0].originKind === "aplus" ? "image_generating" : "done",
      errorCode: missing.length ? failure?.errorCode ?? "IMAGE_GENERATION_FAILED" : null,
      errorMessage: missing.length ? failure?.errorMessage ?? errorMessages.IMAGE_GENERATION_FAILED : null,
      updatedAt: completedAt, completedAt: run.completedAt ?? completedAt,
    }, run);
  }

  jobs.register("image-settle", async ({ jobId, suiteId }) => {
    if (!jobId || !suiteId || !deps.taskRepository || !await deps.repository.getSuite(suiteId)) throw new Error("INVALID_SUITE_ID");
    const batch = await deps.taskRepository.getBatch(jobId);
    const run = await pipelineRepository.getLatestRun(suiteId);
    if (!run || batch?.suiteId !== suiteId || (run.status === "running" && run.currentPhase !== "image_generating")) return;
    const ids = new Set(run.taskIds);
    if (!batch.taskIds.some(id => ids.has(id))) return;
    const tasks = (await deps.taskRepository.listTasks(suiteId)).filter(t => ids.has(t.id) && t.status !== "archived");
    await settleImages(run, tasks);
  });

  async function generateImages(run: SuitePipelineRun, tasks: SuiteTask[], key: string) {
    if (!deps.taskRepository) throw new Error("TASK_REPOSITORY_NOT_CONFIGURED");
    const pending = [];
    for (const task of tasks) {
      const { versions, attempts } = await deps.taskRepository.listTaskVersions(task.id);
      if (!versions.some(v => v.isCurrent) && !attempts.some(a => a.status === "running")) pending.push(task);
    }
    if (pending.length && run.currentPhase !== "done") await createTaskBatch(run.suiteId, pending, "batch", key);
    else await settleImages(run, tasks);
  }

  return { createTaskBatch, generateImages };
}
