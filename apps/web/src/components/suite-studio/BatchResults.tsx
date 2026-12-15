import { useHistoryOnCompletion } from "../generation-history/useHistoryOnCompletion";
import { useStore } from "zustand";
import { createWorkbenchStore } from "../../lib/workbench-store";
import { useMutation } from "@tanstack/react-query";
import { useDraftScope } from "../../context/DraftBoundary";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Download } from "lucide-react";
import { DELIVERY_EXPORT_PRESETS, type DeliveryExportPresetId } from "@picagent/shared/workbench-delivery";
import { SUITE_DOMAINS } from "@picagent/shared/suite-domains";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../shadcn/dropdown-menu";
import { Palette } from "./SuiteOptions";
import { BatchMenu } from "./BatchMenu";
import { Badge } from "../shadcn/badge";
import { Button } from "../shadcn/button";
import { Card } from "../shadcn/card";
import { Textarea } from "../shadcn/textarea";
import { ModelSettingsMessage } from "../../pages/shared";
import { useState } from "react";
import { createGenerationActions, type ApiPlatformProfile } from "../../api/client";
import { readProductCardSnapshot } from "@picagent/shared/product-card";
import { SUITE_CATEGORY_GROUPS, SUITE_CATEGORY_NAMES } from "@picagent/shared/suite-categories";
import { pipelineErrorMessages } from "@picagent/shared/suite-pipeline-errors";
import { ResultCardActions, type ResultCardEditor } from "./ResultCardActions";
import { ListingCopyDrawer } from "../listing-copy/ListingCopyDrawer";
import { SelectedProductCardBar } from "../product-card-picker/SelectedProductCardBar";
import { download, fromRun, message, studioApi, totalImages, type StudioState } from "./studio";
import { StudioDialog } from "./StudioDialog";
import { categoryProgressModel, StudioProgressBar, type StudioProgressStep } from "./StudioProgressBar";
import {
  JOB_SUCCESS_STATUSES,
  readImageEditJobStatus,
  readRetryJobStatus,
  StudioImageEditorHost,
  useResultJob,
} from "./StudioResultShared";

const phaseOrder: Record<string, number> = {
  base_refining: 0,
  structure_planning: 1,
  category_prompting: 2,
  image_generating: 3,
  done: 4,
};
const auxiliaryCategories = new Set<string>(SUITE_CATEGORY_GROUPS.other.categories);
const statuses: Record<string, string> = {
  running: "生成中",
  completed: "已完成",
  partial_failed: "部分失败",
  failed: "生成失败",
  waiting_human_input: "等待补录",
  waiting_base_refine_decision: "精修暂停",
};
const listingCopyBadgeLabels: Record<"running" | "succeeded" | "failed", string> = {
  running: "生成文案中…",
  succeeded: "文案已生成",
  failed: "文案失败",
};
const phaseErrors: Record<string, string> = {
  structure_planning: "STRUCTURE_PLAN_FAILED",
  category_prompting: "CATEGORY_PROMPT_FAILED",
  image_generating: "IMAGE_GENERATION_FAILED",
  done: "IMAGE_GENERATION_FAILED",
};

function runningBadgeText(phase: string, completed: number, total: number): string {
  switch (phase) {
    case "base_refining":
      return "白底精修中…";
    case "structure_planning":
      return "规划结构中…";
    case "category_prompting":
      return "生成提示词中…";
    case "image_generating":
      return total > 0 ? `生成图片中 ${completed}/${total}` : "生成图片中…";
    default:
      return "生成中…";
  }
}

function placeholderPhaseText(phase: string, index: number): string {
  const num = String(index).padStart(2, "0");
  switch (phase) {
    case "base_refining":
      return `白底精修中 · ${num}`;
    case "structure_planning":
      return "规划结构中…";
    case "category_prompting":
      return "编写提示词中…";
    case "image_generating":
      return `生成图片中 · ${num}`;
    default:
      return `等待出图 · ${num}`;
  }
}

function buildProgressModel(
  run: StudioState["pipeline"],
  listingCopy: StudioState["listingCopy"],
  listingCopyEnabled: boolean,
  completed: number,
  total: number,
  categories: StudioState["planning"]["categoryProgress"],
) {
  const running = run?.status === "running";
  const listingCopyRunning = listingCopy?.status === "running";
  const currentPhase = run?.currentPhase ?? "structure_planning";
  const currentOrder = phaseOrder[currentPhase] ?? 1;

  const baseSteps: Array<{ key: string; index: string; label: string; order: number }> = [
    ...(currentPhase === "base_refining" ? [{ key: "base_refining", index: "0", label: "白底精修", order: 0 }] : []),
    { key: "structure_planning", index: "1", label: "规划结构", order: 1 },
    { key: "category_prompting", index: "2", label: "生成提示词", order: 2 },
    {
      key: "image_generating",
      index: "3",
      label: total > 0 ? `生成图片 (${completed}/${total})` : "生成图片",
      order: 3,
    },
  ];

  const steps: StudioProgressStep[] = baseSteps.map((step) => {
    let state: StudioProgressStep["state"] = "pending";
    if (running) {
      if (step.order < currentOrder) state = "done";
      else if (step.order === currentOrder) state = "active";
    } else if (run?.status === "completed") {
      state = "done";
    } else if (run?.status === "partial_failed" || run?.status === "failed") {
      const failOrder = currentPhase === "done" ? 3 : currentOrder;
      if (step.order < failOrder) state = "done";
      else if (step.order === failOrder) state = "failed";
    }
    return { key: step.key, index: step.index, label: step.label, state };
  });

  let copyStep: Pick<StudioProgressStep, "label" | "state">;
  if (listingCopyEnabled || listingCopy) {
    if (listingCopy?.status === "running") copyStep = { label: "生成文案中…", state: "active" };
    else if (listingCopy?.status === "succeeded") copyStep = { label: "文案已生成", state: "done" };
    else if (listingCopy?.status === "failed") copyStep = { label: "文案生成失败", state: "failed" };
    else copyStep = { label: "等待规划", state: "pending" };
    steps.push({ key: "listing_copy", index: "文", label: "上架文案 · " + copyStep.label, state: copyStep.state, alignEnd: true });
  }

  let percent = 15;
  let headline = "正在生成套图…";
  if (running) {
    switch (currentPhase) {
      case "base_refining":
        percent = 10;
        headline = "正在进行商品白底精修，优化主体与背景…";
        break;
      case "structure_planning":
        percent = 18;
        headline = "正在分析商品原图与卖点，规划套图结构…";
        break;
      case "category_prompting":
        if (categories?.total) return { steps, ...categoryProgressModel(categories) };
        percent = 22;
        headline = listingCopyRunning
          ? "正在编写各分类生图提示词，同时并行生成上架文案…"
          : "正在为各分类编写生图提示词与构图指令…";
        break;
      case "image_generating": {
        const ratio = total > 0 ? Math.min(1, completed / total) : 0;
        percent = Math.round(38 + ratio * (listingCopyRunning ? 54 : 60));
        headline = listingCopyRunning
          ? `正在生成商品图片（${completed}/${total}），并行生成上架文案中…`
          : `正在逐张生成商品图片（已完成 ${completed}/${total} 张）…`;
        break;
      }
      default:
        percent = 95;
        headline = "正在整理生成结果…";
        break;
    }
  } else if (listingCopyRunning) {
    percent = 92;
    headline = "套图已生成，正在并行生成商品上架文案…";
  }

  return { steps, percent, headline };
}
type Props = {
  state: StudioState;
  profiles: ApiPlatformProfile[];
  sizes: string[];
  refresh: (id: string, signal?: AbortSignal) => Promise<void>;
  onEdit: (s: StudioState) => void;
  onDelete: (id: string) => void;
};

type CardJob = { id: string; kind: "retry" | "edit" };

function CardJobWatcher({ job, suiteId, refresh, finish, notify }: {
  job: CardJob;
  suiteId: string;
  refresh: Props["refresh"];
  finish: () => void;
  notify: (text: string) => void;
}) {
  useResultJob(
    job.id, job.kind === "retry" ? readRetryJobStatus : readImageEditJobStatus,
    JOB_SUCCESS_STATUSES, suiteId, refresh, finish, notify, "图片生成失败，可在创作板查看详情。",
  );
  return null;
}

export function BatchResults({
  state: s,
  profiles,
  sizes,
  refresh,
  onEdit,
  onDelete,
}: Props) {
  const id = s.suite.id,
    run = s.pipeline,
    c = fromRun(run),
    running = run?.status === "running",
    listingCopyStatus = s.listingCopy?.status,
    listingCopyRunning = listingCopyStatus === "running",
    showProgress = running || listingCopyRunning,
    slots = s.cards,
    ready = slots.filter((x) => x.previewUrl),
    total = slots.length || totalImages(c);
  const convergedComplete =
    !running &&
    slots.length > 0 &&
    ready.length === slots.length &&
    (run?.status === "partial_failed" || run?.status === "failed");
  const pendingFailedCount = slots.length - ready.length;
  const canRetry = !convergedComplete && !running && (run?.status === "failed" || run?.status === "partial_failed")
    && run.errorCode !== "PIPELINE_INTERRUPTED";
  const effectiveStatus = convergedComplete ? "completed" : run?.status;
  const effectiveRun = convergedComplete && run
    ? { ...run, status: "completed" as const, errorCode: null, errorMessage: null }
    : run;
  const progressModel = showProgress
    ? buildProgressModel(effectiveRun, s.listingCopy, c.listingCopy, s.progress.completed, total, s.planning.categoryProgress)
    : null;
  const persistedMessage = convergedComplete ? "" : run?.errorMessage?.trim();
  const errorMessage = convergedComplete
    ? null
    : persistedMessage && !/^[A-Z][A-Z0-9_]*$/.test(persistedMessage)
      ? persistedMessage
      : run && (run.errorCode || persistedMessage)
        ? pipelineErrorMessages[run.errorCode ?? persistedMessage ?? ""] ??
          pipelineErrorMessages[phaseErrors[run.currentPhase]] ?? pipelineErrorMessages.PIPELINE_FAILED
        : null;
  const [submitGeneration] = useState(createGenerationActions);
  const [picked, setPicked] = useState<string[]>([]),
    [notice, setNotice] = useState("");
  const scope = useDraftScope();
  const [facts] = useState(() => createWorkbenchStore(scope, "suite-studio", () => ({ text: "" }), {
    key: "supplement:" + id,
    decode: value => value && typeof value === "object" && "text" in value && typeof value.text === "string"
      ? { text: value.text } : null,
  }));
  const supplement = useStore(facts, draft => draft.text);
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null);
  const [editor, setEditor] = useState<ResultCardEditor | null>(null);
  const [cardJobs, setCardJobs] = useState<Record<string, CardJob>>({});
  function trackJob(taskId: string, kind: CardJob["kind"], jobId: string) {
    setCardJobs(jobs => ({ ...jobs, [taskId]: { id: jobId, kind } }));
  }
  function finishJob(taskId: string, job: CardJob) {
    setCardJobs(jobs => {
      if (jobs[taskId] !== job) return jobs;
      const next = { ...jobs };
      delete next[taskId];
      return next;
    });
  }
  useHistoryOnCompletion("suite_studio", id, running || Object.values(cardJobs).some(job => job.kind === "retry"));
  const [showListingCopy, setShowListingCopy] = useState(false);
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onError: error => setNotice(message(error)),
  });
  const busy = action.isPending;
  function act(fn: () => Promise<void>) {
    if (busy) return;
    setNotice("");
    action.mutate(fn);
  }
  const resume = (action: string, fields?: object) =>
    void act(async () => {
      await studioApi.resume(id, action, fields);
      facts.reset();
      await refresh(id);
    });
  const selected = ready.map((card) => card.parentTaskId).filter((task) => picked.includes(task));
  const structure = s.planning.snapshot?.structure,
    missing = structure?.categoryAllocations.filter((a) => a.missingFacts.some((fact) => fact.trim())) ?? [];
  const palette = structure?.stylePalette;
  const domain = SUITE_DOMAINS.find(item => item.code === structure?.domainCode);
  function exportReady(preset: DeliveryExportPresetId = "original", stitch = false) {
    const ids = ready.filter(slot => !stitch || slot.imageType === "detail").map(slot => slot.parentTaskId);
    act(() => download(studioApi.exportUrl(id, ids, preset, stitch), `${s.suite.name}${stitch ? "-详情长图" : ""}.zip`));
  }
  const originals = s.inputImages[0];
  const productCardSnapshot = readProductCardSnapshot(run?.config?.productCardSnapshot);
  return (
    <section className="grid min-w-0 grid-cols-1 gap-4" role="region" aria-label="生成批次">
      {Object.entries(cardJobs).map(([taskId, job]) => (
        <CardJobWatcher key={job.id} job={job} suiteId={id} refresh={refresh}
          finish={() => finishJob(taskId, job)} notify={setNotice} />
      ))}
      <header className="flex flex-wrap items-center gap-2 rounded-xl border border-solid border-border bg-card p-3">
        <label>
          <input
            aria-label="全选本批次"
            type="checkbox"
            disabled={!ready.length}
            checked={!!ready.length && selected.length === ready.length}
            onChange={(e) => setPicked(e.target.checked ? ready.map((x) => x.parentTaskId) : [])}
          />
        </label>
        <div className="min-w-0 flex-1 basis-44 [&_h3]:truncate [&_small]:text-xs [&_small]:text-muted-foreground">
          <h3>{s.suite.name}</h3>
          <small>
            {new Date(s.suite.createdAt).toLocaleString()} · {slots.length} 张结果
          </small>
        </div>
        <Badge data-status={effectiveStatus ?? "historical"} className="gap-1.5"
          variant={effectiveStatus === "completed" ? "success" : effectiveStatus?.includes("failed") ? "destructive" : running ? "secondary" : "warning"}>
          {running && <span className="inline-block size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />}
          {running
            ? runningBadgeText(run.currentPhase, s.progress.completed, total)
            : (statuses[effectiveStatus ?? ""] ?? "历史批次")}
        </Badge>
        {(listingCopyStatus === "running" ||
          listingCopyStatus === "succeeded" ||
          listingCopyStatus === "failed") && (
          <Button size="sm" variant="outline"
            type="button"
            className="data-[copy-status=succeeded]:text-emerald-800! data-[copy-status=failed]:text-destructive!"
            data-copy-status={listingCopyStatus}
            onClick={() => setShowListingCopy(true)}
          >
            {listingCopyStatus === "running" && <span className="inline-block size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />}
            {listingCopyBadgeLabels[listingCopyStatus]}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setShowListingCopy(true)}>上架文案</Button>
        <Button size="sm" variant="outline"
          disabled={!selected.length || busy}
          onClick={() => void act(() => download(studioApi.exportUrl(id, selected), `${s.suite.name}.zip`))}
        >
          下载所选（{selected.length}）
        </Button>
        <BatchMenu state={s} disabled={busy} onEdit={() => onEdit(s)}
          onDelete={() => { facts.reset(); onDelete(id); }} />
        <div className="flex w-full flex-wrap items-center gap-2 border-t border-border pt-2">
          <Button size="sm" disabled={busy || !ready.length} onClick={() => exportReady()}>
            <Download aria-hidden />下载全部（{ready.length} 张）
          </Button>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={busy || !ready.length}>按平台规格导出<ChevronDown aria-hidden /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {Object.values(DELIVERY_EXPORT_PRESETS).filter(p => p.id !== "original").map(p =>
                <DropdownMenuItem key={p.id} className="grid max-w-72 gap-1" onSelect={() => exportReady(p.id)}>
                  {p.label}<span className="text-xs text-muted-foreground">{p.description}</span>
                </DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="outline" disabled={busy || !ready.some(slot => slot.imageType === "detail")}
            onClick={() => exportReady("original", true)}>详情长图</Button>
          <Button size="sm" variant="ghost" asChild>
            <Link to="/create/canvas/$suiteId" params={{ suiteId: id }} search={{ view: "gallery" }}>货架预览</Link>
          </Button>
        </div>
      </header>
      {productCardSnapshot && (
        <SelectedProductCardBar card={productCardSnapshot} readOnly compact />
      )}
      {progressModel && (
        <StudioProgressBar {...progressModel} progressLabel="套图生成进度" stepsLabel="生成阶段进度" />
      )}
      {!running && (errorMessage || canRetry) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {errorMessage && <span><ModelSettingsMessage message={errorMessage} code={run?.errorCode ?? undefined} /></span>}
          {canRetry && <Button size="sm" type="button" disabled={busy || Object.keys(cardJobs).length > 0} onClick={() => resume("retry_failed")}>
            {pendingFailedCount ? `一键重试未完成图片（${pendingFailedCount} 张）` : "从失败阶段重试"}
          </Button>}
        </div>
      )}
      {run?.status === "waiting_base_refine_decision" && (
        <Card className="grid-cols-1 gap-3 border-amber-200 bg-amber-50 p-4 text-amber-950 [&_small]:text-sm">
          <b>白底精修失败</b>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => resume("retry_base_refine")}>
            重试精修
          </Button>
          {profiles.some((p) => p.code === c.platform && p.mainImageBackground !== "pure_white_required") && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => resume("skip_base_refine")}>
              用原图继续
            </Button>
          )}
        </Card>
      )}
      {run?.status === "waiting_human_input" && (
        <Card className="grid-cols-1 gap-3 border-amber-200 bg-amber-50 p-4 text-amber-950 [&_small]:text-sm">
          <strong>补充商品事实后继续</strong>
          <small>
            {[
              ...(structure?.mainAllocation?.missingFacts ?? []),
              ...missing.filter((a) => a.count !== 0 || !auxiliaryCategories.has(a.category))
                .flatMap((a) => a.missingFacts.filter((fact) => fact.trim())),
            ].join("；")}
          </small>
          <Textarea
            aria-label="补充商品事实"
            value={supplement}
            onChange={event => {
              facts.setState({ text: event.target.value });
              facts.save();
            }}
          />
          <Button
            disabled={busy || !supplement.trim()}
            onClick={() => resume("submit_missing_facts", { supplementText: supplement })}
          >
            提交补录并继续
          </Button>
          {(["selling_points", "lifestyle"] as const).map(
            key =>
              missing.some(a => SUITE_CATEGORY_GROUPS[key].categories.some(code => code === a.category)) && (
                <Button size="sm" variant="outline"
                  key={key}
                  disabled={busy}
                  onClick={() => resume("submit_missing_facts", { counts: { [key]: 0 }, ...(c.mode === "smart" && { removedCategories: SUITE_CATEGORY_GROUPS[key].categories }) })}
                >
                  将{SUITE_CATEGORY_GROUPS[key].name}改为 0 张并继续
                </Button>
              ),
          )}
        </Card>
      )}
      {!convergedComplete && run?.errorCode === "PIPELINE_INTERRUPTED" && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => resume("resume_after_interrupt")}>
          继续中断的批次
        </Button>
      )}
      {structure && <details className="rounded-lg border border-solid border-border bg-card p-3">
        <summary className="cursor-pointer font-medium">图片结构计划 · 主图 {structure.mainAllocation?.count ?? structure.mainImageCount ?? c.counts.main} 张 · 详情图 {structure.detailImageCount ?? 0} 张</summary>
        <div className="mt-3 grid gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {palette && <><Palette colors={[palette.primary, palette.secondary, palette.background]} />{structure.styleSpec?.name ?? "本批色板"}</>}
            {structure.domainCode && <Badge variant="secondary" title={structure.detectedDomain?.reason}>
              {c.productDomain === "auto" ? "自动识别" : "指定品类"} · {domain?.name ?? "通用"}
            </Badge>}
          </div>
          {typeof structure.globalStyleCard?.promptPrefix === "string" &&
            <p className="break-words text-muted-foreground">{structure.globalStyleCard.promptPrefix}</p>}
          {[...(structure.mainAllocation ? [structure.mainAllocation] : []), ...structure.categoryAllocations]
            .filter(item => item.count > 0).map(item => <div key={item.category} className="flex flex-wrap items-baseline gap-2">
              <Badge variant="secondary">{SUITE_CATEGORY_NAMES[item.category] ?? item.category} · {item.count} 张</Badge>
              <span className="break-words">{item.reason}</span>
            </div>)}
        </div>
      </details>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] items-start gap-3">
        {originals && (
          <figure className="relative m-0 grid overflow-hidden rounded-xl border border-solid border-border bg-card [&_figcaption]:absolute [&_figcaption]:top-2 [&_figcaption]:left-2 [&_figcaption]:rounded-md [&_figcaption]:bg-white/90 [&_figcaption]:px-2 [&_figcaption]:py-1 [&_figcaption]:text-xs">
            <Button variant="ghost" className="aspect-square h-auto w-full rounded-none p-0 [&_img]:size-full [&_img]:object-contain" onClick={() => setPreview({ url: originals.originalPreviewUrl, title: "商品原图" })}>
              <img src={originals.thumbnailPreviewUrl} alt="商品原图" />
            </Button>
            <figcaption>原图</figcaption>
          </figure>
        )}
        {slots.map((card, index) => {
          const task = card.parentTaskId,
            updating = !!cardJobs[task] || card.taskStatus === "generating" || card.taskStatus === "refining",
            type =
              SUITE_CATEGORY_NAMES[String(card.categoryCode ?? card.promptSnapshot.categoryCode)] ??
              (card.imageType === "main" ? "主图" : "详情图");
          return (
            <article
              key={task}
              data-result-card
              aria-busy={updating}
              data-failed={card.taskStatus === "failed"}
              className="overflow-hidden rounded-xl border border-solid border-border bg-card shadow-sm data-[failed=true]:border-destructive! data-[selected=true]:border-primary data-[selected=true]:ring-1"
              data-selected={picked.includes(task)}
            >
              <div className="relative grid aspect-square place-items-center bg-muted text-muted-foreground [&_input]:absolute [&_input]:top-2 [&_input]:right-2 [&_input]:size-4 [&_input]:accent-primary">
                {card.previewUrl ? (
                  <>
                    <Button variant="ghost" className="aspect-square h-auto w-full rounded-none p-0 [&_img]:size-full [&_img]:object-contain"
                      aria-label={"放大 " + card.title}
                      onClick={() => setPreview({ url: card.previewUrl!, title: card.title })}
                    >
                      <img src={card.previewUrl} alt={card.title} />
                    </Button>
                    <input
                      type="checkbox"
                      aria-label={"选择 " + card.title}
                      checked={picked.includes(task)}
                      onChange={(e) =>
                        setPicked((p) => (e.target.checked ? [...p, task] : p.filter((x) => x !== task)))
                      }
                    />
                  </>
                ) : card.taskStatus === "failed" ? (
                  <div className="grid gap-1 break-words px-3 text-center text-sm text-destructive">
                    <strong>生成失败</strong>
                    {card.errorMessage && <span><ModelSettingsMessage message={card.errorMessage} code={card.errorCode ?? undefined} /></span>}
                  </div>
                ) : (
                  <span className={running ? "animate-pulse text-sm text-muted-foreground" : undefined}>
                    {running ? placeholderPhaseText(run.currentPhase, index + 1) : "未生成"}
                  </span>
                )}
                <strong className="pointer-events-none absolute top-2 left-2 max-w-[75%] truncate rounded-md bg-white/90 px-2 py-1 text-xs text-foreground shadow-sm" data-type-badge title={card.title}>
                  {type}
                </strong>
              </div>
              {card.previewUrl && updating && <p role="status" className="px-2 pt-2 text-xs text-primary">正在更新这张图…</p>}
              {card.previewUrl && !updating && card.taskStatus === "failed" && <div role="alert" className="bg-red-50 p-2 text-xs text-destructive">
                <strong>生成失败 · </strong><ModelSettingsMessage message={card.errorMessage || "请重试"} code={card.errorCode ?? undefined} />
              </div>}
              {card.sellingPointLayoutName && <Badge variant="secondary" className="mx-2 mt-2 max-w-[calc(100%-1rem)] whitespace-normal">
                版式：{card.sellingPointLayoutName}
              </Badge>}
              {card.visualQc?.status === "repaired" && (
                <Badge variant="secondary" className="mx-2 mt-2" title={card.visualQc.repairDirective ?? undefined}>
                  已自动纠偏
                </Badge>
              )}
              {card.visualQc?.status === "passed" && <p className="px-2 pt-2 text-xs text-emerald-800">未发现明显结构问题</p>}
              {card.visualQc?.status === "skipped" && <p className="px-2 pt-2 text-xs text-muted-foreground">商品核对未完成，可重新核对</p>}
              {card.visualQc?.status === "warning" && <div className="grid gap-1 bg-amber-50 p-2 text-xs break-words text-amber-900">
                {card.visualQc.finalIssues.filter(issue => issue.severity === "severe").map((issue, i) => <p key={i}>{issue.description}</p>)}
                <span>可点「重绘」调整</span>
              </div>}
              <ResultCardActions
                card={card}
                disabled={busy || (running && !card.previewUrl && card.taskStatus !== "failed") || updating}
                onDownload={card.previewUrl ? () => void download(card.previewUrl!, card.exportFilename ?? `${card.title}.png`).catch(error => setNotice(message(error))) : undefined}
                onEdit={setEditor}
                onRefresh={() => refresh(id)}
                suiteRedraw={card.originKind === "suite_plan"} resolution={{ suiteId: id, sizes }}
                submitGeneration={submitGeneration}
                onRedrawStarted={(batchId) => { trackJob(card.parentTaskId, "retry", batchId); setNotice("已提交单张生成。"); }}
                onArchived={() => refresh(id)}
              />
            </article>
          );
        })}
        {running &&
          !slots.length &&
          Array.from({ length: total }, (_, i) => (
            <div key={i} className="relative grid aspect-square place-items-center rounded-xl bg-muted">
              <span className="animate-pulse text-sm text-muted-foreground">{placeholderPhaseText(run.currentPhase, i + 1)}</span>
              <small className="absolute top-3 left-3 text-muted-foreground">{String(i + 1).padStart(2, "0")}</small>
            </div>
          ))}
      </div>
      {s.planning.notGeneratedReasons.map((r) => (
        <small key={r.category}>
          {SUITE_CATEGORY_NAMES[r.category]}：{r.reasons.join("；")}
        </small>
      ))}
      {notice && (
        <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <ModelSettingsMessage message={notice} />
        </p>
      )}
      {showListingCopy && <ListingCopyDrawer state={s} profiles={profiles} close={() => setShowListingCopy(false)} />}
      <StudioImageEditorHost
        card={editor?.card ?? null}
        initialTool={editor?.initialTool}
        onClose={() => setEditor(null)}
        onEditJobStarted={(jobId, taskId) => trackJob(taskId, "edit", jobId)}
        onRetryJobStarted={(jobId, taskId) => trackJob(taskId, "retry", jobId)}
        onNotify={setNotice}
      />
      {preview && (
        <StudioDialog title={preview.title} close={() => setPreview(null)}>
          <img className="max-h-[75vh] w-full object-contain" src={preview.url} alt={preview.title} />
        </StudioDialog>
      )}
    </section>
  );
}
