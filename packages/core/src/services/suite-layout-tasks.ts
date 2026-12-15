import { randomUUID } from "node:crypto";
import type { TaskRecompositeText, TaskRelayout } from "@picagent/shared/creation-schemas";
import { SELLING_POINT_LAYOUTS } from "@picagent/shared/selling-point-layouts";
import type { StudioDependencies } from "../app-dependencies.js";
import type { PlanItem, SuiteTask, TaskGenerationAttempt, TaskImageVersion } from "../types.js";
import { composeSuiteTaskPrompt, promptSha256 } from "../suite-task-prompt.js";
import { compositeSuiteLayout, designPalette, imageHash, withIcons, type LayeredDesign } from "./suite-layered-compositor.js";
import { errorMessages } from "../api-errors.js";

export function relayoutTask(task: SuiteTask, request: TaskRelayout, item?: PlanItem, current?: TaskImageVersion) {
  const layout = SELLING_POINT_LAYOUTS.find(entry => entry.id === request.layoutId)!;
  const oldDesign = current?.contextSnapshot.layeredDesign as LayeredDesign | undefined;
  const existing = task.generationParams.textContent ?? item?.textContent;
  const textContent = oldDesign
    ? [oldDesign.headline, oldDesign.subheadline, ...oldDesign.items.map(row => [row.title, row.subtitle].filter(Boolean).join(" "))].filter(Boolean)
    : Array.isArray(existing) ? existing : [];
  const copy = textContent.map(line => typeof line === "string" ? line : line?.text).filter(Boolean);
  const palette = designPalette(oldDesign?.palette ?? current?.contextSnapshot.stylePalette ?? task.generationParams.stylePalette);
  const generationParams = {
    ...task.generationParams, sellingPointLayoutId: layout.id, sellingPointLayoutVersion: layout.version,
    ...(request.renderMode && { layoutRenderMode: request.renderMode }), textContent, stylePalette: palette,
  };
  // Discard the previous category composition entirely, including any old role or redraw directives.
  const section = (name: string) => task.promptDraft.match(new RegExp(`(?:^|\\n)${name}：([\\s\\S]*?)(?=\\n(?:商品事实约束|全局风格卡|当前类别提示词|单卡人工补充)：|$)`))?.[1];
  const facts = section("商品事实约束");
  const overlay = item?.allowsTextOverlay !== "no" && task.generationParams.textOverlayMode !== "none";
  const promptDraft = composeSuiteTaskPrompt({
    globalStyleCard: task.globalStyleCard, platformConstraints: section("平台约束"), factConstraints: facts,
    categoryPrompt: [
      `按商品原图重新构图：${layout.name}。`, layout.promptDirective.composition, layout.promptDirective.lighting,
      `非商品区域主色 ${palette.primary}、辅色 ${palette.secondary}、底色 ${palette.background}，色号不上图。`,
      facts && !copy.length && `商品事实：${facts}`,
      overlay && copy.length ? `${layout.promptDirective.textHierarchy}\n上图渲染文案（准确呈现）：${JSON.stringify(copy)}`
        : "不添加营销文案，保留商品原有印刷字。",
    ].filter(Boolean).join("\n"),
  });
  return { ...task, promptDraft, promptSha256: promptSha256(promptDraft), generationParams };
}

export type LayeredPlan = Omit<LayeredDesign, "baseBackgroundObjectKey" | "baseBackgroundSha256" | "zoomCrop"> & {
  zoomSourceKey?: string;
};

export async function compositeBackground(deps: StudioDependencies, plan: LayeredPlan, base: Buffer, key: string) {
  const { zoomSourceKey, ...layers } = plan;
  const design = { ...layers, baseBackgroundObjectKey: key, baseBackgroundSha256: imageHash(base) };
  const zoom = zoomSourceKey ? await deps.storage.get(zoomSourceKey) : null;
  return compositeSuiteLayout(base, design, zoom ? { bytes: zoom.bytes, objectKey: zoom.key } : undefined);
}

export async function recompositeTaskText(deps: StudioDependencies, task: SuiteTask, request: TaskRecompositeText) {
  const repo = deps.taskRepository!;
  const history = await repo.listTaskVersions(task.id);
  const source = history.versions.find(version => request.versionId ? version.id === request.versionId : version.isCurrent);
  if (!source) throw new Error(request.versionId ? "INVALID_TASK_VERSION" : "TASK_VERSION_NOT_LAYERED");
  const design = source.contextSnapshot.layeredDesign as LayeredDesign | undefined;
  if (!design) throw new Error("TASK_VERSION_NOT_LAYERED");
  const [base, zoom] = await Promise.all([
    deps.storage.get(design.baseBackgroundObjectKey),
    design.zoomCrop ? deps.storage.get(design.zoomCrop.objectKey) : null,
  ]);
  if (!base || imageHash(base.bytes) !== design.baseBackgroundSha256 ||
      (design.zoomCrop && (!zoom || imageHash(zoom.bytes) !== design.zoomCrop.sha256))) throw new Error("TASK_INVALID_SOURCE");
  const copy = {
    headline: request.headline,
    subheadline: request.subheadline === null ? undefined : (request.subheadline ?? design.subheadline),
    items: request.items ? withIcons(request.items.map((item, i) => ({ ...item, icon: item.icon ?? design.items[i]?.icon }))) : design.items,
  };
  const result = await compositeSuiteLayout(base.bytes, { ...design, ...copy }, zoom ? { bytes: zoom.bytes, objectKey: zoom.key } : undefined)
    .catch((error: unknown) => {
      const code = error instanceof Error ? error.message : "";
      throw new Error(["text_overflow", "empty_slot", "unsafe_margin"].includes(code) ? "TASK_LAYERED_TEXT_INVALID" : "TASK_INVALID_SOURCE");
    });
  const now = new Date().toISOString();
  const batchId = randomUUID(), slotId = randomUUID(), attemptId = randomUUID();
  const objectKey = `suites/${task.suiteId}/tasks/${task.id}/versions/${randomUUID()}/final.png`;
  const { visualQc: _qc, visualAuditPending: _pending, visualAuditRunId: _runId, layeredPlan: _plan, ...context } = source.contextSnapshot;
  const lineage = { tool: "recomposite_text", parentVersionId: source.id, sourceVersionId: source.id, sourceTaskId: task.id };
  // task_image_versions requires a unique attempt. Use the same reservation and current/final
  // transaction as generation, but never enqueue this local operation or resolve a model.
  const recompositeSummary = `基于冻结底图进行本地排版，文案为 ${JSON.stringify(copy)}`;
  const { providerPrompt: _provider, repairedProviderPrompt: _repair, ...sourcePrompt } = source.promptSnapshot;
  const finalPrompt = typeof sourcePrompt.finalPrompt === "string" && sourcePrompt.finalPrompt.trim()
    ? sourcePrompt.finalPrompt : recompositeSummary;
  const attempt: TaskGenerationAttempt = {
    id: attemptId, slotId, attemptNo: 1, provider: "local", model: "sharp", endpoint: "/v1/images/edits",
    requestSummary: { ...lineage, local: true }, promptSha256: promptSha256(recompositeSummary),
    promptSnapshot: { ...sourcePrompt, ...lineage, finalPrompt, recompositeSummary, textContent: copy },
    contextSnapshot: {
      ...context, ...lineage, channel: null, model: "sharp", visualQcEnabled: false,
      layeredDesign: result.layeredDesign, layeredValidation: result.validation,
    },
    sourceKind: "original", sourceObjectKey: design.baseBackgroundObjectKey, sourceInputImageId: null, sourceBaseVersionId: null,
    status: "running", errorCode: null, errorMessage: null, externalRequestId: null, startedAt: now, finishedAt: null,
  };
  await repo.beginBatch({
    batch: { id: batchId, suiteId: task.suiteId, kind: "single", requestedCount: 1, taskIds: [task.id],
      status: "running", idempotencyKey: batchId, createdAt: now, startedAt: now, finishedAt: null },
    slots: [{ id: slotId, batchId, taskId: task.id, slotOrdinal: 1, retryOfSlotId: null, status: "generating",
      selectedVersionId: null, createdAt: now, completedAt: null }],
    attempts: [attempt],
  });
  try {
    await deps.storage.put({ key: objectKey, bytes: result.bytes, contentType: result.mimeType });
    const { version } = await repo.completeAttempt({
      taskId: task.id, attemptId, slotId, objectKey, processObjectKeys: [], completedAt: new Date().toISOString(),
      width: result.width, height: result.height, mimeType: result.mimeType, sha256: result.sha256,
    });
    return version;
  } catch {
    await repo.failAttempt(attemptId, "GENERATION_PERSIST_FAILED", errorMessages.GENERATION_PERSIST_FAILED, new Date().toISOString());
    throw new Error("GENERATION_PERSIST_FAILED");
  }
}
