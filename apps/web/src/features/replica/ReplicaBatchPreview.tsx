import { useHistoryOnCompletion } from "../../components/generation-history/useHistoryOnCompletion";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { Badge } from "../../components/shadcn/badge";
import { Button } from "../../components/shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/shadcn/dropdown-menu";
import { Input } from "../../components/shadcn/input";
import { Textarea } from "../../components/shadcn/textarea";
import { useNavigate } from "@tanstack/react-router";
import { ModelSettingsMessage } from "../../pages/shared";
import { useEffect, useState } from "react";
import { readProductCardSnapshot } from "@picagent/shared/product-card";
import { createGenerationActions, suiteApi } from "../../api/client";
import { SelectedProductCardBar } from "../../components/product-card-picker/SelectedProductCardBar";
import { download, message, studioApi } from "../../components/suite-studio/studio";
import { ResultCardActions, type ResultCardEditor } from "../../components/suite-studio/ResultCardActions";
import { StudioDialog } from "../../components/suite-studio/StudioDialog";
import { StudioProgressBar } from "../../components/suite-studio/StudioProgressBar";
import {
  JOB_SUCCESS_STATUSES,
  readImageEditJobStatus,
  readRetryJobStatus,
  StudioImageEditorHost,
  useResultJob,
} from "../../components/suite-studio/StudioResultShared";
import {
  REPLICA_CLONE_LEVEL_LABELS,
  REPLICA_SCENE_LABELS,
  replicaApi,
  type ReplicaCloneLevel,
  type ReplicaResultCard,
  type ReplicaSceneType,
  type ReplicaStudioState,
} from "./replica-types";

const STATUS_LABELS: Record<string, string> = {
  running: "生成中",
  completed: "已完成",
  partial_failed: "部分失败",
  failed: "生成失败",
};

function runningStatusText(phase: string, completed: number, total: number): string {
  if (phase === "replica_analyzing") return "分析中…";
  if (phase === "image_generating") {
    return total > 0 ? `生成中 ${completed}/${total}` : "生成中…";
  }
  return "处理中…";
}

function progressSummary(phase: string, completed: number, total: number) {
  if (phase === "replica_analyzing") {
    return {
      percent: 25,
      headline: "正在分析参考图构图、光影与版式，生成复刻提示词…",
      analyzeState: "active" as const,
      generateState: "pending" as const,
    };
  }
  const ratio = total > 0 ? Math.min(1, completed / total) : 0;
  return {
    percent: Math.round(40 + ratio * 58),
    headline: total > 0 ? `正在生成复刻图片（已完成 ${completed}/${total} 张）…` : "正在生成复刻图片…",
    analyzeState: "done" as const,
    generateState: "active" as const,
  };
}

function readSnapshotString(snapshot: Record<string, unknown>, key: string): string | null {
  const value = snapshot[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readSnapshotRecord(snapshot: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = snapshot[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readSnapshotCopy(snapshot: Record<string, unknown>): Array<{ role?: string; text: string; position?: string }> {
  const value = snapshot.copy;
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      role: typeof item.role === "string" ? item.role : undefined,
      text: typeof item.text === "string" ? item.text : "",
      position: typeof item.position === "string" ? item.position : undefined,
    }))
    .filter((item) => Boolean(item.text));
}

export interface ReplicaBatchPreviewProps {
  state: ReplicaStudioState;
  refresh: (id: string, signal?: AbortSignal) => Promise<void>;
  onDelete: (id: string) => void;
}

interface BatchNotice {
  text: string;
  linkLabel?: string;
  linkTo?: "/assets";
}

export function ReplicaBatchPreview({
  state,
  refresh,
  onDelete,
}: ReplicaBatchPreviewProps) {
  const navigate = useNavigate();
  const id = state.suite.id;
  const run = state.pipeline;
  const running = run?.status === "running";
  const currentPhase = run?.currentPhase ?? "replica_analyzing";
  const cards = state.cards;
  const ready = cards.filter((card) => Boolean(card.previewUrl));
  const references = state.replicaReferences ?? [];
  const total = state.progress.total;
  const completed = state.progress.completed;
  const isStyleSketch = Boolean(state.styleSketch);
  const productCardSnapshot = readProductCardSnapshot(
    state.productCardSnapshot ?? run?.config?.productCardSnapshot,
  );
  const convergedComplete =
    !running &&
    cards.length > 0 &&
    ready.length === cards.length &&
    (run?.status === "partial_failed" || run?.status === "failed");
  const effectiveStatus = convergedComplete ? "completed" : run?.status;

  const sceneLabel =
    run?.config.sceneType && run.config.sceneType in REPLICA_SCENE_LABELS
      ? REPLICA_SCENE_LABELS[run.config.sceneType as ReplicaSceneType]
      : "爆品图复刻";
  const levelLabel =
    run?.config.cloneLevel && run.config.cloneLevel in REPLICA_CLONE_LEVEL_LABELS
      ? REPLICA_CLONE_LEVEL_LABELS[run.config.cloneLevel as ReplicaCloneLevel]
      : null;

  const progress = running ? progressSummary(currentPhase, completed, total) : null;
  const statusText = running
    ? runningStatusText(currentPhase, completed, total)
    : (STATUS_LABELS[effectiveStatus ?? ""] ?? "历史批次");

  const [submitGeneration] = useState(createGenerationActions);
  const scope = useDraftScope();
  const client = useQueryClient();
  const [notice, setNotice] = useState<BatchNotice | null>(null);
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(state.suite.name);

  const [promptCard, setPromptCard] = useState<ReplicaResultCard | null>(null);
  const [promptDraftInput, setPromptDraftInput] = useState("");
  const [editor, setEditor] = useState<ResultCardEditor | null>(null);
  const [confirmDeleteBatch, setConfirmDeleteBatch] = useState(false);

  const [retryJob, setRetryJob] = useState("");
  useHistoryOnCompletion("replica", id, running || !!retryJob);
  const [retryingTaskId, setRetryingTaskId] = useState<string | null>(null);
  const [editJob, setEditJob] = useState("");
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);

  useEffect(() => {
    setNameDraft(state.suite.name);
  }, [state.suite.name]);

  const setNoticeText = (text: string) => setNotice(text ? { text } : null);

  useResultJob(
    retryJob,
    readRetryJobStatus,
    JOB_SUCCESS_STATUSES,
    id,
    refresh,
    (nextJob) => {
      setRetryJob(nextJob);
      if (!nextJob) setRetryingTaskId(null);
    },
    setNoticeText,
    "图片生成失败，请检查提示词或稍后重试。",
  );

  useResultJob(
    editJob,
    readImageEditJobStatus,
    JOB_SUCCESS_STATUSES,
    id,
    refresh,
    (nextJob) => {
      setEditJob(nextJob);
      if (!nextJob) setEditingTaskId(null);
    },
    setNoticeText,
    "图片编辑生成失败，请重试。",
  );

  const callbacks = {
    onMutate: () => setNotice(null),
    onError: (error: Error) => setNoticeText(message(error)),
  };
  const rename = useMutation({
    ...callbacks,
    mutationFn: (name: string) => suiteApi.rename(id, name),
    async onSuccess() {
      await refresh(id);
      setRenaming(false);
      setNoticeText("任务名已更新。");
    },
  });
  function handleRenameSubmit() {
    const name = nameDraft.trim();
    if (!name) return setNoticeText("任务名不能为空。");
    if (name === state.suite.name) return setRenaming(false);
    rename.mutate(name);
  }
  const resume = useMutation({
    ...callbacks,
    mutationFn: () => submitGeneration(id, "resume", key => replicaApi.resume(id, key)),
    async onSuccess() {
      await refresh(id);
      setNoticeText("已重新启动复刻流程。");
    },
  });
  const delivery = useMutation({
    ...callbacks,
    mutationFn: (card?: ReplicaResultCard) => card
      ? download(card.previewUrl!, card.exportFilename ?? `${card.title}.png`)
      : download(studioApi.exportUrl(id, ready.map(item => item.parentTaskId)), `${state.suite.name}.zip`),
  });
  const deletion = useMutation({
    ...callbacks,
    mutationFn: () => suiteApi.delete(id),
  });
  const regenerate = useMutation({
    ...callbacks,
    mutationFn: ({ card, prompt }: { card: ReplicaResultCard; prompt: string }) =>
      submitGeneration(card.parentTaskId, prompt, key => suiteApi.generateTask(card.parentTaskId, prompt, key)),
    onSuccess(result, { card }) {
      setPromptCard(null);
      setRetryingTaskId(card.parentTaskId);
      setRetryJob(result.batchId);
      setNoticeText("已提交新提示词重新生成…");
    },
  });
  function handleOpenPromptDialog(card: ReplicaResultCard) {
    setPromptCard(card);
    setPromptDraftInput(card.promptDraft ?? card.promptText ?? "");
  }

  const archive = useMutation({
    ...callbacks,
    mutationFn: async ({ card, reverse }: { card: ReplicaResultCard; reverse: boolean }) => {
      if (reverse) await replicaApi.saveReverseAsset(id, card.parentTaskId);
      else if (card.editChildTaskId) await suiteApi.selectImageEditVersion(card.editChildTaskId, card.versionId!, "final");
      else await suiteApi.selectTaskVersion(card.parentTaskId, card.versionId!, "final");
    },
    async onSuccess(_, { card, reverse }) {
      await client.invalidateQueries({ queryKey: queryKeys.assets(scope) });
      if (!reverse) await refresh(id);
      setNotice({
        text: reverse ? "已存为爆品图反推资产（草稿），可在图片资源库查看和发布。"
          : card.editChildTaskId ? "已将当前编辑版本设为终版并确认归档到图片资源库（AI 生成结果 · 编辑生成）。"
          : "已设为终版并确认归档到图片资源库（AI 生成结果）。",
        linkLabel: "前往图片库", linkTo: "/assets",
      });
    },
  });
  const busy = [rename, resume, delivery, deletion, regenerate, archive].some(action => action.isPending);

  const canResume =
    !running &&
    !convergedComplete &&
    (run?.status === "failed" || run?.status === "partial_failed");
  const resumeLabel =
    run?.currentPhase === "replica_analyzing" || cards.length < references.length
      ? "重试分析"
      : "继续生成";

  const promptSnapshot = promptCard?.promptSnapshot ?? {};
  const snapshotSharedStyle = promptCard ? readSnapshotString(promptSnapshot, "sharedStyle") : null;
  const snapshotVisualStructure = promptCard ? readSnapshotRecord(promptSnapshot, "visualStructure") : null;
  const snapshotCopy = promptCard ? readSnapshotCopy(promptSnapshot) : [];

  return (
    <section className="grid gap-4" role="region" aria-label="复刻批次">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card p-4 shadow-sm">
        <div className="min-w-0 [&_small]:text-xs [&_small]:text-muted-foreground">
          {renaming ? (
            <form
              className="flex items-center gap-2 [&_button]:shrink-0"
              onSubmit={(event) => {
                event.preventDefault();
                handleRenameSubmit();
              }}
            >
              <Input
                type="text"
                aria-label="任务名称"
                value={nameDraft}
                onChange={(event) => setNameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setRenaming(false);
                    setNameDraft(state.suite.name);
                  }
                }}
                autoFocus
              />
              <Button variant="outline" type="submit" disabled={busy || !nameDraft.trim()}>
                保存
              </Button>
              <Button variant="outline"
                type="button"
                disabled={busy}
                onClick={() => {
                  setRenaming(false);
                  setNameDraft(state.suite.name);
                }}
              >
                取消
              </Button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2 [&_h3]:m-0 [&_h3]:text-base [&_h3]:wrap-anywhere">
              <h3>{state.suite.name}</h3>
              <Button variant="outline"
                type="button"
                className="h-7 px-2 text-xs"
                aria-label="重命名任务"
                disabled={busy}
                onClick={() => {
                  setNameDraft(state.suite.name);
                  setRenaming(true);
                }}
              >
                重命名
              </Button>
            </div>
          )}
          <small>
            {sceneLabel}
            {levelLabel ? ` · ${levelLabel}` : ""} · {new Date(state.suite.createdAt).toLocaleString()} · 共 {total} 张
          </small>
        </div>

        <div role="group" aria-label="批次操作" className="flex flex-wrap items-center gap-2">
          {isStyleSketch && <Badge variant="warning">风格示意</Badge>}
          <Badge data-status={effectiveStatus ?? "historical"} variant={running ? "secondary" : effectiveStatus === "completed" ? "success" : "warning"}>
            {statusText}
          </Badge>
          <Button variant="outline"
            type="button"
            disabled={!ready.length || busy}
            onClick={() => delivery.mutate(undefined)}
          >
            ZIP 下载（{ready.length}）
          </Button>
          <Button variant="outline"
            type="button"
            className="text-destructive"
            disabled={running || busy}
            onClick={() => setConfirmDeleteBatch(true)}
          >
            删除批次
          </Button>
        </div>
      </header>

      {productCardSnapshot && (
        <SelectedProductCardBar card={productCardSnapshot} readOnly compact />
      )}

      {progress && (
        <StudioProgressBar
          headline={progress.headline}
          percent={progress.percent}
          progressLabel="复刻生成进度"
          stepsLabel="复刻阶段进度"
          steps={[
            { key: "replica_analyzing", index: "1", label: "分析参考图", state: progress.analyzeState },
            { key: "image_generating", index: "2", label: total > 0 ? `生成复刻图 (${completed}/${total})` : "生成复刻图", state: progress.generateState },
          ]}
        />
      )}

      {canResume && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-amber-50 p-3 text-amber-900" role="alert">
          <span><ModelSettingsMessage code={run?.errorCode ?? undefined} message={run?.errorMessage || "复刻批次未完成，可继续执行。"} /></span>
          <Button variant="outline" type="button" disabled={busy || !!retryJob || !!editJob} onClick={() => resume.mutate()}>
            {resumeLabel}
          </Button>
        </div>
      )}

      {notice && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-accent px-3 py-2 text-accent-foreground" role="status">
          <span>{notice.text}</span>
          <div className="flex flex-wrap items-center gap-2">
            {notice.linkLabel && notice.linkTo && (
              <Button variant="outline" type="button" onClick={() => void navigate({ to: notice.linkTo! })}>
                {notice.linkLabel}
              </Button>
            )}
            <Button variant="outline" type="button" onClick={() => setNotice(null)} aria-label="关闭提示">
              ×
            </Button>
          </div>
        </div>
      )}

      {cards.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] items-start gap-4">
          {cards.map((card, index) => {
            const cardSketch = Boolean(card.styleSketch ?? isStyleSketch);
            const cardGenerating =
              (running && !card.previewUrl) ||
              card.taskStatus === "generating" ||
              retryingTaskId === card.parentTaskId ||
              editingTaskId === card.parentTaskId;
            const cardFailed = !cardGenerating && (!card.previewUrl || card.taskStatus === "failed");
            const isFinal = card.sourceRole === "parent_final" || card.sourceRole === "edit_final";

            return (
              <article
                key={card.parentTaskId}
                className="min-w-0 rounded-xl border border-solid border-border bg-card shadow-sm"
                data-replica-card
                data-task-id={card.parentTaskId}
              >
                <div role="group" aria-label="复刻图片对比" className="relative grid aspect-square place-items-center overflow-hidden rounded-t-xl bg-muted data-[pending=true]:animate-pulse" data-pending={!card.previewUrl && cardGenerating}>
                  {card.previewUrl ? (
                    <Button variant="ghost" className="size-full rounded-none p-0 [&_img]:size-full [&_img]:object-contain"
                      type="button"
                      aria-label={`放大查看 ${card.title}`}
                      onClick={() => setPreview({ url: card.previewUrl!, title: card.title })}
                    >
                      <img src={card.previewUrl} alt={card.title} />
                    </Button>
                  ) : cardGenerating ? (
                    <span className="text-sm text-muted-foreground">
                      生成中 · {String(index + 1).padStart(2, "0")}
                    </span>
                  ) : (
                    <div className="p-4 text-center text-destructive">
                      <strong>生成失败</strong>
                      <p>{card.errorMessage || "图片生成失败，请重试"}</p>
                    </div>
                  )}
                  {card.replicaReferenceThumbnailUrl && (
                    <div className="pointer-events-none absolute top-2 left-2 box-border size-11 overflow-hidden rounded-md border-2 border-solid border-white bg-white shadow-md [&_img]:size-full [&_img]:object-contain" title="对应参考图">
                      <img src={card.replicaReferenceThumbnailUrl} alt={`${card.title} 参考图`} />
                    </div>
                  )}
                  {cardSketch && <Badge className="absolute top-2 right-2 bg-amber-100 text-amber-950 shadow-sm" variant="warning">风格示意</Badge>}
                  {card.previewUrl && cardGenerating && (
                    <div className="absolute right-2 bottom-2 rounded-md bg-black/70 px-2 py-1 text-xs text-white">生成中…</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
                  <span className="min-w-0 truncate font-medium" title={card.title}>
                    {card.title}
                  </span>
                  <small className="text-xs text-muted-foreground data-[card-state=failed]:text-destructive" data-card-state={cardGenerating ? "generating" : cardFailed ? "failed" : "succeeded"}>
                    {cardGenerating
                      ? "生成中"
                      : cardFailed
                        ? "失败"
                        : card.isEditedDerived
                          ? isFinal
                            ? `终版 · 已编辑 · v${card.versionNumber ?? 1}`
                            : `已编辑 · v${card.versionNumber ?? 1}`
                          : isFinal
                            ? `终版 · v${card.versionNumber ?? 1}`
                            : `v${card.versionNumber ?? 1}`}
                  </small>
                </div>

                {cardFailed && card.previewUrl && card.errorMessage && (
                  <p className="px-3 text-xs text-destructive" role="alert">
                    {card.errorMessage}
                  </p>
                )}

                <ResultCardActions
                  card={card}
                  disabled={busy || running || cardGenerating || Boolean(retryJob || editJob)}
                  onDownload={card.previewUrl ? () => delivery.mutate(card) : undefined}
                  onEdit={setEditor}
                  submitGeneration={submitGeneration}
                  onRedrawStarted={(batchId) => {
                    setRetryingTaskId(card.parentTaskId);
                    setRetryJob(batchId);
                    setNotice({ text: "已提交单张生成。" });
                  }}
                  onArchived={async () => {
                    await refresh(id);
                    setNotice({ text: `已删除「${card.title}」。` });
                  }}
                >
                  <CardMenu card={card} busy={busy} generating={cardGenerating}
                    onEdit={() => handleOpenPromptDialog(card)}
                    onSave={reverse => archive.mutate({ card, reverse })} />
                </ResultCardActions>
              </article>
            );
          })}
        </div>
      ) : running || total > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] items-start gap-4">
          {Array.from({ length: Math.max(total, 1) }, (_, index) => {
            const ref = references[index];
            return (
              <div
                key={ref?.id ?? index}
                className="relative grid aspect-square animate-pulse place-items-center rounded-xl bg-muted"
                data-replica-skeleton
              >
                {ref?.thumbnailPreviewUrl && (
                  <div className="pointer-events-none absolute top-2 left-2 box-border size-11 overflow-hidden rounded-md border-2 border-solid border-white bg-white shadow-md [&_img]:size-full [&_img]:object-contain" title="对应参考图">
                    <img src={ref.thumbnailPreviewUrl} alt={ref.filename} />
                  </div>
                )}
                <span className="text-sm text-muted-foreground">
                  {running
                    ? currentPhase === "replica_analyzing"
                      ? `分析中 · ${String(index + 1).padStart(2, "0")}`
                      : `生成中 · ${String(index + 1).padStart(2, "0")}`
                    : "暂无结果"}
                </span>
                <small className="absolute right-3 bottom-3 text-muted-foreground">{String(index + 1).padStart(2, "0")}</small>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-6 text-center text-muted-foreground" role="status">
          当前批次结果卡片已全部删除。
        </div>
      )}

      {promptCard && (
        <StudioDialog
          title={`提示词 · ${promptCard.title}`}
          close={() => setPromptCard(null)}
          className="wrap-anywhere"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>提示词修订 v{promptCard.promptRevision ?? 1}</span>
            {promptCard.versionNumber && <span>当前图片 v{promptCard.versionNumber}</span>}
            {promptCard.templateVersionId && <span>模板 {promptCard.templateVersionId.slice(0, 8)}</span>}
          </div>

          <label className="grid gap-2">
            <span>生图提示词（修改后重新生成会创建新图片版本，历史快照保持冻结）</span>
            <Textarea
              aria-label="复刻提示词"
              rows={6}
              value={promptDraftInput}
              onChange={(event) => setPromptDraftInput(event.target.value)}
            />
          </label>

          {(snapshotSharedStyle || snapshotVisualStructure || snapshotCopy.length > 0) && (
            <details className="rounded-md bg-muted p-3 [&_summary]:cursor-pointer">
              <summary>查看分析快照信息（只读）</summary>
              <div className="mt-3 grid gap-3 text-xs leading-relaxed">
                {snapshotSharedStyle && (
                  <div>
                    <strong>共享风格</strong>
                    <p>{snapshotSharedStyle}</p>
                  </div>
                )}
                {snapshotCopy.length > 0 && (
                  <div>
                    <strong>新文案区块</strong>
                    <ul>
                      {snapshotCopy.map((item, idx) => (
                        <li key={idx}>
                          {item.role ? `[${item.role}] ` : ""}
                          {item.text}
                          {item.position ? `（${item.position}）` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {snapshotVisualStructure && Object.keys(snapshotVisualStructure).length > 0 && (
                  <div>
                    <strong>视觉结构</strong>
                    <dl className="grid gap-2 [&_dt]:font-medium [&_dd]:m-0">
                      {Object.entries(snapshotVisualStructure).map(([key, value]) => (
                        <div key={key}>
                          <dt>{key}</dt>
                          <dd>{Array.isArray(value) ? value.join("、") : String(value ?? "")}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
              </div>
            </details>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline"
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(promptDraftInput).catch(() => undefined);
                setNotice({ text: "提示词已复制。" });
              }}
            >
              复制提示词
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" type="button" onClick={() => setPromptCard(null)}>
                取消
              </Button>
              <Button type="button"
                disabled={busy || !!retryJob || running || !promptDraftInput.trim()}
                onClick={() => regenerate.mutate({ card: promptCard, prompt: promptDraftInput.trim() })}
              >
                保存并重新生成
              </Button>
            </div>
          </div>
        </StudioDialog>
      )}

      <StudioImageEditorHost
        card={editor?.card ?? null}
        initialTool={editor?.initialTool}
        onClose={() => setEditor(null)}
        onEditJobStarted={(childTaskId, parentTaskId) => {
          setEditingTaskId(parentTaskId);
          setEditJob(childTaskId);
        }}
        onRetryJobStarted={(batchId, parentTaskId) => {
          setRetryingTaskId(parentTaskId);
          setRetryJob(batchId);
        }}
        onNotify={setNoticeText}
      />

      {confirmDeleteBatch && (
        <StudioDialog title="删除复刻批次" close={() => setConfirmDeleteBatch(false)}>
          <p>确定删除批次「{state.suite.name}」吗？删除后将从生成记录中移除。</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span />
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" type="button" onClick={() => setConfirmDeleteBatch(false)}>
                取消
              </Button>
              <Button variant="destructive" type="button"
                disabled={busy}
                onClick={() => deletion.mutate(undefined, { onSuccess: () => onDelete(id) })}
              >
                确认删除
              </Button>
            </div>
          </div>
        </StudioDialog>
      )}

      {preview && (
        <StudioDialog title={preview.title} close={() => setPreview(null)}>
          <img className="block" src={preview.url} alt={preview.title} />
        </StudioDialog>
      )}
    </section>
  );
}

function CardMenu({ card, busy, generating, onEdit, onSave }: {
  card: ReplicaResultCard;
  busy: boolean;
  generating: boolean;
  onEdit: () => void;
  onSave: (reverse: boolean) => void;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return <div className="col-span-3" ref={setContainer}>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" className="w-full" size="sm" aria-label={`更多操作 ${card.title}`} disabled={busy}>更多操作</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent container={container} align="end">
        <DropdownMenuItem disabled={busy || generating} onSelect={onEdit}>查看/编辑提示词</DropdownMenuItem>
        <DropdownMenuItem disabled={busy || !card.versionId} onSelect={() => onSave(false)}>保存到图片资源库</DropdownMenuItem>
        <DropdownMenuItem disabled={busy || !card.previewUrl} onSelect={() => onSave(true)}>存为爆品图反推资产</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
}

export { ReplicaBatchPreview as ReplicaBatchResults };
