import { useMutation } from "@tanstack/react-query";
import { SUITE_REPAIR_PRESETS, type SuiteRepairPreset, type RedrawMode } from "@picagent/shared/suite-repair-presets";
import { Button } from "../shadcn/button";
import { Textarea } from "../shadcn/textarea";
import { useState, type ReactNode } from "react";
import { ADDITIONAL_PROMPT_MAX_LENGTH, type ResolvedDeliverySlot } from "@picagent/shared/workbench-delivery";
import { ModelSettingsMessage } from "../../pages/shared";
import { suiteApi, type createGenerationActions } from "../../api/client";
import { StudioDialog } from "./StudioDialog";
import type { TaskRelayout } from "@picagent/shared/creation-schemas";
import { SELLING_POINT_LAYOUTS, type SellingPointLayout } from "@picagent/shared/selling-point-layouts";
import { SellingPointLayoutModal } from "./SellingPointLayoutModal";
import { QuickCopyDialog } from "./QuickCopyDialog";
import { message, type StudioState } from "./studio";

type InitialTool = "restore_product" | "change_text";
export type ResultCardEditor = { card: ResolvedDeliverySlot; initialTool?: InitialTool };

export function ResultCardActions({
  card, disabled, onDownload, onEdit, submitGeneration, onRedrawStarted, onArchived, onRefresh, resolution,
  suiteRedraw = false, allowChangeText = true, children,
}: {
  card: ResolvedDeliverySlot & Partial<StudioState["cards"][number]>;
  onRefresh?: () => Promise<void>;
  disabled: boolean;
  onDownload?: () => void;
  onEdit: (editor: ResultCardEditor) => void;
  submitGeneration: ReturnType<typeof createGenerationActions>;
  onRedrawStarted: (batchId: string) => void;
  onArchived: () => Promise<void>;
  resolution?: { suiteId: string; sizes: string[] };
  suiteRedraw?: boolean;
  allowChangeText?: boolean;
  children?: ReactNode;
}) {
  const [dialog, setDialog] = useState<"redraw" | "delete" | null>(null);
  const [prompt, setPrompt] = useState("");
  const [redrawMode, setMode] = useState<RedrawMode>("from_original");
  const [repairPreset, setPreset] = useState<SuiteRepairPreset>();
  const [size, setSize] = useState("");
  const taskId = card.parentTaskId;
  const retryAttemptId = card.previewUrl ? card.failedAttemptId : null;
  const canRetry = card.taskStatus === "failed" && (!card.previewUrl || !!retryAttemptId);
  const layout: SellingPointLayout | undefined = SELLING_POINT_LAYOUTS.find(item => item.id === card.sellingPointLayoutId);
  const [quick, setQuick] = useState<"layout" | "copy" | null>(null);
  const sellingPoint = suiteRedraw && ["feature_benefit", "material_detail"].includes(card.categoryCode ?? "");
  const changeLayout = useMutation({
    mutationFn: (body: TaskRelayout) => submitGeneration(taskId, body, key => suiteApi.relayoutTask(taskId, body, key)),
    onSuccess: ({ batchId }) => { setQuick(null); onRedrawStarted(batchId); },
  });
  const audit = useMutation({
    mutationFn: () => suiteApi.visualAudit(taskId, card.versionId!),
    onSuccess: () => onRefresh?.(),
  });
  const repair = useMutation({
    mutationFn: () => {
      const qc = card.visualQc!;
      const focus = qc.finalIssues.filter(issue => issue.severity === "severe").map(issue => issue.description);
      const additionalPrompt = (qc.repairDirective || `对照商品原图修正：${focus.join("、")}`).slice(0, ADDITIONAL_PROMPT_MAX_LENGTH);
      const body = { redrawMode: "from_original" as const, additionalPrompt };
      return submitGeneration(taskId, body, key => suiteApi.generateTask(taskId, body, key));
    },
    onSuccess: ({ batchId }) => onRedrawStarted(batchId),
  });
  const mutation = useMutation({ mutationFn: confirm });
  const { error, isPending: submitting } = mutation;
  const retry = useMutation({
    mutationFn: () => retryAttemptId
      ? submitGeneration(taskId, { retryAttemptId }, key => suiteApi.retryAttempt(retryAttemptId, key))
      : submitGeneration(taskId, { directRetry: true }, key => suiteApi.generateTask(taskId, {}, key)),
    onSuccess: ({ batchId }) => onRedrawStarted(batchId),
  });
  const locked = disabled || submitting || retry.isPending || repair.isPending || changeLayout.isPending;
  const cannotEdit = locked || !card.previewUrl || !card.versionId;

  function open(next: "redraw" | "delete") {
    mutation.reset();
    retry.reset();
    setPrompt("");
    setSize("");
    setMode(card.versionId ? "from_current" : "from_original");
    setPreset(undefined);
    setDialog(next);
  }

  async function confirm() {
    if (locked) return;
    if (dialog === "redraw") {
      const additionalPrompt = prompt.trim();
      const params = { additionalPrompt, ...(suiteRedraw && { redrawMode, repairPreset }) };
      const { batchId } = await submitGeneration(taskId, { size, ...params }, async (key) => {
        if (resolution && size) {
          await suiteApi.batchUpdateTaskParams(resolution.suiteId, { taskIds: [taskId], generationParams: { size } });
        }
        return suiteApi.generateTask(taskId, params, key);
      });
      onRedrawStarted(batchId);
    } else {
      await suiteApi.updateTask(taskId, { status: "archived" });
      await onArchived();
    }
    setDialog(null);
  }

  return (
    <>
      <div role="group" aria-label="图片操作" className="grid grid-cols-3 gap-1 p-2 [&_button]:px-1! [&_button]:text-xs!">
        {canRetry && (
          <Button className="col-span-full" size="sm" type="button" disabled={locked} onClick={() => retry.mutate()}>重试</Button>
        )}
        <Button variant="ghost" size="sm" type="button" disabled={!onDownload} onClick={onDownload}>下载</Button>
        <Button variant="ghost" size="sm" type="button" disabled={locked} onClick={() => open("redraw")}>重绘</Button>
        <Button variant="ghost" size="sm" type="button" disabled={cannotEdit} onClick={() => onEdit({ card })}>图片编辑</Button>
        <Button variant="ghost" size="sm" type="button" disabled={cannotEdit} onClick={() => onEdit({ card, initialTool: "restore_product" })}>商品还原</Button>
        {allowChangeText && (
          <Button variant="ghost" size="sm" type="button" disabled={cannotEdit} onClick={() => onEdit({ card, initialTool: "change_text" })}>AI 改字</Button>
        )}
        <Button variant="ghost" size="sm" type="button" disabled={locked} onClick={() => open("delete")}>删除</Button>
        {sellingPoint && card.previewUrl && <Button variant="outline" size="sm" type="button" disabled={locked}
          onClick={() => { changeLayout.reset(); setQuick("layout"); }}>换版式</Button>}
        {suiteRedraw && card.layeredDesign && <Button variant="outline" size="sm" type="button" disabled={cannotEdit}
          onClick={() => setQuick("copy")}>秒改文案</Button>}
        {suiteRedraw && card.canAudit && <Button variant="outline" size="sm" type="button"
          disabled={cannotEdit || audit.isPending || card.visualAuditPending} onClick={() => audit.mutate()}>
          {card.visualAuditPending || audit.isPending ? "核对中…" : "核对商品"}
        </Button>}
        {suiteRedraw && card.visualQc?.status === "warning" && <>
          <span className="col-span-full pt-1 text-xs text-muted-foreground">修复将调用生图模型，可能产生费用</span>
          <Button className="col-span-full" size="sm" type="button" disabled={cannotEdit || card.visualAuditPending}
            title={card.visualQc.repairDirective ?? undefined} onClick={() => repair.mutate()}>对照原图修复</Button>
        </>}
        {children}
      </div>
      {(audit.error || repair.error) && <p role="alert" className="px-2 pb-2 text-sm text-destructive">
        <ModelSettingsMessage message={message(audit.error ?? repair.error)} />
      </p>}
      {quick === "layout" && <SellingPointLayoutModal single maxCount={1}
        selectedIds={card.sellingPointLayoutId ? [card.sellingPointLayoutId] : []}
        close={() => setQuick(null)} busy={locked} error={changeLayout.error ? message(changeLayout.error) : undefined}
        apply={([id]) => {
          const layout = SELLING_POINT_LAYOUTS.find(item => item.id === id);
          if (layout) changeLayout.mutate({ layoutId: layout.id });
        }} />}
      {quick === "copy" && card.layeredDesign && card.versionId && <QuickCopyDialog key={card.versionId}
        taskId={taskId} versionId={card.versionId} design={card.layeredDesign}
        minItems={layout?.variants["1:1"].featureBoxes ? 1 : 0}
        close={() => setQuick(null)} refresh={onRefresh} />}
      {canRetry && retry.error && <p role="alert" className="px-2 pb-2 text-sm text-destructive">
        <ModelSettingsMessage message={message(retry.error)} />
      </p>}
      {dialog && (
        <StudioDialog title={dialog === "redraw" ? "重绘图片" : "删除结果卡"} close={() => setDialog(null)} dismissDisabled={submitting}>
          <form className="grid gap-4 [&_label]:grid [&_label]:gap-1 [&_select]:h-9 [&_select]:rounded-md [&_select]:border-input" onSubmit={(event) => { event.preventDefault(); mutation.mutate(); }}>
            {dialog === "redraw" ? (
              <>
                {suiteRedraw && <>
                  <div role="group" aria-label="重绘方式" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                    {(["from_original", "from_current"] as const).map(mode =>
                      <Button key={mode} type="button" variant="ghost" className="aria-pressed:bg-card aria-pressed:shadow-sm"
                        aria-pressed={redrawMode === mode} disabled={locked || mode === "from_current" && !card.versionId}
                        onClick={() => setMode(mode)}>{mode === "from_original" ? "按原图重新生成" : "沿当前图微调"}</Button>)}
                  </div>
                  <div role="group" aria-label="快捷返修" className="flex flex-wrap gap-2">
                    {SUITE_REPAIR_PRESETS.map(preset =>
                      <Button key={preset.id} type="button" size="sm" variant={repairPreset === preset.id ? "default" : "outline"}
                        aria-pressed={repairPreset === preset.id} title={preset.promptDirective} disabled={locked}
                        onClick={() => setPreset(repairPreset === preset.id ? undefined : preset.id)}>
                        {{ product_drift: "外观还原", text: "修正文字", factuality: "信息校正", design: "提升质感" }[preset.id]}
                      </Button>)}
                  </div>
                </>}
                {resolution && (
                  <label>
                    输出分辨率
                    <select value={size} disabled={locked} onChange={(event) => setSize(event.target.value)}>
                      <option value="">原分辨率</option>
                      {resolution.sizes.map((option) => <option key={option}>{option}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  附加提示词（选填）
                  <Textarea rows={4} maxLength={ADDITIONAL_PROMPT_MAX_LENGTH} value={prompt} disabled={locked} onChange={(event) => setPrompt(event.target.value)} />
                </label>
              </>
            ) : <p>删除「{card.title}」当前结果卡？</p>}
            {error && <p role="alert">{message(error)}</p>}
            <Button type="submit" variant={dialog === "redraw" ? "default" : "destructive"} disabled={locked}>
              {dialog === "redraw" ? "确认重绘" : "确认删除"}
            </Button>
          </form>
        </StudioDialog>
      )}
    </>
  );
}
