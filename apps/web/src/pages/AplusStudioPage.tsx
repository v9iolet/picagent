import { useHistoryOnCompletion } from "../components/generation-history/useHistoryOnCompletion";
import { useNavigate } from "@tanstack/react-router";
import { useGuestPreview } from "../components/GuestPreviewEmptyState";
import { usePendingOriginals, type OriginalPreview } from "../hooks/usePendingOriginals";
import { useDraftScope } from "../context/DraftBoundary";
import { useStore } from "zustand";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../lib/query";
import { useProduct } from "../features/products/product-queries";
import { aplusKeys, useAplusCache, useAplusState } from "../features/aplus/aplus-queries";
import { Badge } from "../components/shadcn/badge";
import { Button } from "../components/shadcn/button";
import { Input } from "../components/shadcn/input";
import { ModelSettingsMessage } from "./shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  APLUS_SIZE_PRESETS, isAplusPlanStale, normalizeAplusLanguage, validateAplusSizePresets,
} from "@picagent/shared/aplus";
import { ApiHttpError, createGenerationActions, fetchApiResponse, suiteApi, type ApiImage } from "../api/client";
import { modelSettingsReadNotice, usePlatforms, useModelSettings } from "../context/AppConfigContext";
import { AppShell } from "../components/AppShell";
import { GenerationHistoryButton, GenerationHistoryDrawer } from "../components/generation-history/GenerationHistoryDrawer";
import { formatHistoryTime } from "../components/generation-history/history-model";
import { toSelectedProductCardSummary } from "../components/product-card-picker/types";
import { message } from "../components/suite-studio/studio";
import { StudioProgressBar } from "../components/suite-studio/StudioProgressBar";
import { AplusConfigPanel } from "../features/aplus/AplusConfigPanel";
import { AplusEmptyState } from "../features/aplus/AplusEmptyState";
import { AplusPlanReview } from "../features/aplus/AplusPlanReview";
import { AplusResultCards } from "../features/aplus/AplusResultCards";
import { createAplusWorkspace } from "../features/aplus/aplus-draft-store";
import {
  aplusApi, configForPlatform, currentPlanInput, makeAplusAiWritePayload, makeAplusPayload, newAplusDraft,
  type AplusConfig, type AplusDraft, type AplusStudioState,
} from "../features/aplus/aplus-studio";
import { CreateToolsNav } from "../features/create/CreateToolsNav";

interface Props {
  suiteId?: string;
  initialProductCardId?: string;
}

const batchStatusLabels: Record<string, string> = {
  waiting_human_input: "等待确认",
  completed: "已完成",
  partial_failed: "部分失败",
  failed: "生成失败",
};

export function AplusStudioPage({ suiteId, initialProductCardId }: Props) {
  const navigate = useNavigate();
  const scope = useDraftScope();
  const [workspace] = useState(() => createAplusWorkspace(scope));
  const [restored] = useState(workspace.store.getState);
  const [blank, setBlank] = useState(false);
  const activeId = suiteId ?? (initialProductCardId || blank ? undefined : restored.suiteId ?? undefined);
  const routeKey = activeId ? `suite:${activeId}` : initialProductCardId ? `card:${initialProductCardId}` : blank ? "new" : restored.routeKey;
  return (
    <AplusWorkspace
      workspace={workspace}
      key={routeKey}
      suiteId={activeId}
      initialProductCardId={activeId ? undefined : initialProductCardId}
      routeKey={routeKey}
      onNew={() => {
        workspace.clear();
        setBlank(true);
        return navigate({ to: "/create/aplus" });
      }}
    />
  );
}

function draftFromBatch(state: AplusStudioState): AplusDraft {
  const draft = newAplusDraft();
  const { inputSnapshot: input, productCardSnapshot: card } = state;
  return {
    ...draft,
    images: state.inputImages,
    config: input ? {
      platform: input.platform,
      targetMarket: input.targetMarket,
      language: normalizeAplusLanguage(input.language),
      visualStyle: input.visualStyle ?? "auto",
      sizePresets: input.sizePresets,
      modules: input.modules,
      productInfo: input.productInfo,
      productCard: card ? toSelectedProductCardSummary(card) : null,
      resolution: state.resolution ?? draft.config.resolution,
    } : draft.config,
  };
}

function AplusWorkspace({
  suiteId, initialProductCardId, routeKey, onNew, workspace,
}: Props & { workspace: ReturnType<typeof createAplusWorkspace>; routeKey: string; onNew: () => Promise<void> }) {
  const navigate = useNavigate();
  const pending = usePendingOriginals("aplus");
  const scope = useDraftScope();
  const { guest, allowAction } = useGuestPreview();
  const settings = useModelSettings();
  const { modelSettings } = settings;
  const { platforms: profiles, error: platformsError } = usePlatforms();
  const client = useQueryClient();
  const cache = useAplusCache(scope);
  const batch = useAplusState(scope, suiteId);
  const state = batch.data;
  const loading = !!suiteId && batch.isPending;
  const loadFailed = Boolean(suiteId && batch.error && !state);
  const saved = useStore(workspace.store);
  const draft = saved.routeKey === routeKey ? saved.draft : state ? draftFromBatch(state) : newAplusDraft();
  const currentDraft = () => workspace.store.getState().draft;
  function commitDraft(next: AplusDraft) {
    if (workspace.store.getState().routeKey === routeKey) workspace.save({ routeKey, suiteId: suiteId ?? null, draft: next });
  }
  const hydrated = useRef(saved.routeKey === routeKey);
  useLayoutEffect(() => {
    if (!hydrated.current && (!suiteId || state)) {
      hydrated.current = true;
      workspace.save({ routeKey, suiteId: suiteId ?? null, draft: state ? draftFromBatch(state) : newAplusDraft() });
    }
  }, [workspace, routeKey, suiteId, state]);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [submitGeneration] = useState(createGenerationActions);
  const [forcedStale, setForcedStale] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const resultsRef = useRef<HTMLElement>(null);
  const [binding, setBinding] = useState(initialProductCardId);
  const awaiting = state?.pipeline?.currentPhase === "awaiting_confirmation";
  const cardId = binding ?? (awaiting ? draft.config.productCard?.cardId : undefined);
  const card = useProduct(cardId);
  // A plan may have been prepared using an older revision than the current card.
  useEffect(() => {
    if (awaiting && cardId) {
      void client.invalidateQueries({ queryKey: queryKeys.product(scope, cardId) }, { cancelRefetch: false });
    }
  }, [awaiting, cardId, client, scope]);
  const loadingCard = !!binding && card.isPending;
  const fallbackProfile = profiles.find(({ code }) => code === "amazon") ?? profiles[0];
  function updateConfig(config: AplusConfig) {
    const current = currentDraft();
    let aiWrite = current.aiWrite;
    if (!config.productCard || config.productCard.cardId !== current.config.productCard?.cardId) {
      aiWrite = undefined;
    } else if (aiWrite?.truncated && config.productInfo !== current.config.productInfo) {
      aiWrite = { ...aiWrite, truncated: false };
    }
    commitDraft({ ...current, config, aiWrite });
    if (guest) {
      const defaults = newAplusDraft().config;
      const baseline = fallbackProfile ? configForPlatform(defaults, fallbackProfile) : defaults;
      if (JSON.stringify({ ...config, productInfo: config.productInfo.trim() }) === JSON.stringify(baseline)) {
        workspace.clear();
      }
    }
  }

  useEffect(() => {
    const previous = document.title;
    document.title = "A+详情 · PicAgent";
    return () => { document.title = previous; };
  }, []);

  useEffect(() => {
    if (platformsError) setNotice(message(platformsError));
  }, [platformsError]);

  useEffect(() => {
    if (!cardId || card.isFetching || (!card.data && !card.error)) return;
    const current = workspace.store.getState().draft;
    if (!binding && current.config.productCard?.cardId !== cardId) return;
    const missing = card.error instanceof ApiHttpError && card.error.status === 404;
    if (card.error && !missing) {
      if (binding) setBinding(undefined);
      setNotice(message(card.error));
      return;
    }
    if (missing) setNotice("商品信息卡已不存在，请重新选择。");
    const productCard = !card.error && card.data?.status === "published" ? toSelectedProductCardSummary(card.data) : null;
    if (binding) {
      setBinding(undefined);
      if (!productCard && !missing) setNotice("指定商品信息卡已归档，请重新选择。");
    }
    if (productCard?.cardId !== current.config.productCard?.cardId ||
        productCard?.revision !== current.config.productCard?.revision) {
      workspace.save({ routeKey, suiteId: suiteId ?? null, draft: {
        ...current, config: { ...current.config, productCard }, aiWrite: undefined,
      } });
    }
  }, [workspace, routeKey, suiteId, binding, cardId, card.data, card.error, card.isFetching]);

  const running = state?.pipeline?.status === "running";
  useHistoryOnCompletion("aplus", suiteId, running || !!draft.job);
  const { images } = draft;
  const config = !draft.config.platform && fallbackProfile ? configForPlatform(draft.config, fallbackProfile) : draft.config;
  const profile = profiles.find(({ code }) => code === config.platform);
  const validSize = Boolean(profile && validateAplusSizePresets(config.sizePresets, profile.detailSizePresets));
  const failed = state?.pipeline?.status === "failed" || state?.pipeline?.status === "partial_failed";
  const planningFailed = failed && state?.pipeline?.currentPhase === "aplus_planning";
  const stale = Boolean((awaiting || planningFailed) && state?.inputSnapshot && (
    forcedStale || isAplusPlanStale(state.inputSnapshot, currentPlanInput(config, images))
  ));
  const refresh = () => cache.refresh(suiteId!);
  const onError = (error: Error) => setNotice(message(error));
  const onMutate = () => setNotice("");
  const plan = useMutation({
    mutationFn: async () => {
      const payload = makeAplusPayload(config, await preparedImages());
      const previous = awaiting || planningFailed ? suiteId : undefined;
      const unchanged = workspace.trackDraft();
      const result = await submitGeneration("plan", payload, key => aplusApi.start(previous, payload, key));
      // Remember the new batch even if the user left this tool while the request ran.
      if (unchanged()) {
        workspace.save({
          routeKey: `suite:${result.suiteId}`, suiteId: result.suiteId,
          draft: { ...currentDraft(), config, planEdits: null, job: null },
        });
      }
      return result;
    },
    onMutate, onError,
    onSuccess: ({ suiteId: id }) => cache.refresh(id),
  });
  const write = useMutation({
    mutationFn: async () => {
      const payload = makeAplusAiWritePayload(config, await preparedImages());
      const unchanged = workspace.trackDraft();
      const suggestion = await aplusApi.aiWrite(payload);
      return unchanged() ? suggestion : null;
    },
    onMutate, onError,
    onSuccess(suggestion) {
      if (!suggestion) return;
      const { productInfo, truncated } = suggestion;
      const current = currentDraft();
      if (current.config.productCard?.cardId !== config.productCard?.cardId) return;
      commitDraft({
        ...current, config: { ...current.config, productInfo },
        aiWrite: { previousInfo: config.productInfo, truncated },
      });
    },
  });
  const save = useMutation({ mutationFn: savePlan, onMutate, onError });
  const confirmation = useMutation({
    mutationFn: async () => {
      const payload = makeAplusPayload(config, images);
      await savePlan();
      return submitGeneration("confirm", payload, key => aplusApi.confirm(suiteId!, payload, key));
    },
    onMutate,
    onSuccess: refresh,
    onError(error) {
      onError(error);
      if (error instanceof ApiHttpError && error.code === "APLUS_PLAN_STALE") {
        setForcedStale(true);
        if (cardId) void client.invalidateQueries({ queryKey: queryKeys.product(scope, cardId) });
      }
    },
  });
  const resume = useMutation({
    mutationFn: () => submitGeneration("resume", suiteId, key => aplusApi.resume(suiteId!, key)),
    onMutate, onError, onSuccess: refresh,
  });
  const upload = useMutation({ mutationFn: uploadFiles, onMutate, onError });
  const remove = useMutation({ mutationFn: removeImage, onMutate, onError });
  const rename = useMutation({
    mutationFn: () => suiteApi.rename(suiteId!, name.trim()),
    onMutate, onError,
    async onSuccess() {
      await refresh();
      setEditingName(false);
    },
  });
  const deletion = useMutation({
    mutationFn: () => suiteApi.delete(suiteId!),
    onMutate, onError,
    async onSuccess() {
      await onNew();
      cache.remove(suiteId!);
    },
  });
  const action = [plan, write, save, confirmation, resume, upload, remove, rename, deletion].some(item => item.isPending);
  const confirmBlocked = loading || loadingCard || !validSize;
  const configBlocked = loadFailed ? "批次读取失败，请点击「重新读取」或「＋ 新建」。"
    : loading ? "正在读取批次…" : loadingCard ? "正在读取商品信息卡…"
    : upload.isPending ? "正在上传商品原图…" : running ? "当前批次正在处理。"
    : !profile ? "请选择可用的平台。" : !validSize ? "请选择可用的详情尺寸。" : "";
  const canPlan = !configBlocked && images.length + pending.entries.length > 0 && config.modules.length > 0
    && Boolean(config.productCard || config.productInfo.trim());
  const busy = Boolean(action || running || loading || loadFailed || loadingCard);
  const planModules = draft.planEdits ?? state?.modules ?? [];

  async function preparedImages() {
    if (!pending.entries.length || suiteId) return images;
    const result = await pending.upload(config.productCard?.name || "A+详情原图");
    commitDraft({ ...currentDraft(), images: result.images, uploadSuiteId: result.suiteId });
    pending.clear();
    return result.images;
  }

  function hasVisionModel() {
    if (scope === "offline") return true;
    const reason = modelSettingsReadNotice(settings) || (!modelSettings?.preferences.vision ? "请先配置默认文本模型" : "");
    if (reason) {
      setNotice(reason);
      if (settings.error) void settings.refreshModelSettings();
    }
    return !reason;
  }

  function startPlan() {
    if (!allowAction()) return;
    if (!hasVisionModel()) return;
    if (!canPlan) return;
    plan.mutate(undefined, {
      onSuccess: result => {
        setForcedStale(false);
        void navigate({ to: "/create/aplus", search: { suite: result.suiteId } });
      },
    });
  }

  function aiWrite() {
    if (!allowAction() || busy || !(images.length + pending.entries.length) || !profile || !config.productCard) return;
    if (hasVisionModel()) write.mutate();
  }

  function undoAiWrite() {
    const current = currentDraft();
    if (busy || !current.aiWrite) return;
    commitDraft({
      ...current,
      config: { ...current.config, productInfo: current.aiWrite.previousInfo },
      aiWrite: undefined,
    });
  }

  async function savePlan() {
    if (!suiteId || !state || !draft.planEdits) return;
    const key = aplusKeys.state(scope, suiteId);
    await client.cancelQueries({ queryKey: key });
    const saved = await aplusApi.savePlan(suiteId, draft.planEdits);
    client.setQueryData<AplusStudioState>(key, previous => previous && { ...previous, ...saved });
    commitDraft({ ...currentDraft(), planEdits: null });
  }

  async function uploadFiles(files: File[]) {
    if (!suiteId && !draft.uploadSuiteId && scope !== "offline") { await pending.add(files); return; }
    let uploadSuiteId = draft.uploadSuiteId;
    if (!uploadSuiteId) {
      const created = await suiteApi.create(config.productCard?.name || "A+详情原图");
      uploadSuiteId = created.id;
      const copied: ApiImage[] = [];
      try {
        for (const image of images) {
          const original = await fetchApiResponse(image.originalPreviewUrl);
          if (!original.ok) throw new Error(`无法读取商品原图「${image.originalFilename}」。`);
          const file = new File([await original.blob()], image.originalFilename, { type: image.mimeType });
          copied.push(await suiteApi.upload(uploadSuiteId, file, copied.length + 1));
        }
      } catch (error) {
        await suiteApi.delete(uploadSuiteId).catch(() => undefined);
        throw error;
      }
      commitDraft({ ...currentDraft(), images: copied, uploadSuiteId });
    }
    for (const file of files) {
      const current = currentDraft();
      const ordinal = [1, 2, 3, 4, 5, 6].find((value) => !current.images.some((image) => image.ordinal === value))!;
      const image = await suiteApi.upload(uploadSuiteId, file, ordinal);
      commitDraft({ ...current, images: [...current.images, image] });
    }
  }

  async function removeImage(preview: OriginalPreview) {
    const image = images.find(item => item.id === preview.id);
    if (!image) { pending.remove(preview.id); return; }
    if (draft.uploadSuiteId === image.suiteId) await suiteApi.removeInputImage(image.suiteId, image.id);
    commitDraft({ ...currentDraft(), images: images.filter(item => item.id !== image.id) });
  }

  function deleteBatch() {
    if (state && !busy && window.confirm(`确定删除批次「${state.suite.name}」吗？删除后将从生成记录中移除。`)) {
      deletion.mutate();
    }
  }

  const batchSizes = state?.inputSnapshot?.sizePresets ?? [];
  const batchPlatform = state?.inputSnapshot?.platform;
  const platformName = profiles.find(({ code }) => code === batchPlatform)?.name ?? batchPlatform;
  const batchMeta = [platformName, batchSizes.map((key) => APLUS_SIZE_PRESETS[key].name).join(" / "), formatHistoryTime(state?.suite.createdAt)]
    .filter(Boolean).join(" · ");
  const planning = state?.pipeline?.currentPhase === "aplus_planning";
  const moduleCount = planning ? state.inputSnapshot?.modules.length ?? 0 : planModules.length;
  const total = state?.progress.total || moduleCount * batchSizes.length;
  const completed = state?.progress.completed ?? 0;
  const badgeText = running
    ? (planning ? "策划中…" : total > 0 ? `生成中 ${completed}/${total}` : "生成中…")
    : batchStatusLabels[state?.pipeline?.status ?? ""];
  const processing = plan.isPending || confirmation.isPending || resume.isPending || running;
  const status = loading ? "正在读取 A+ 批次" : processing ? "A+详情处理中"
    : awaiting ? "等待方案确认" : "工作台就绪";

  return (
    <AppShell
      activeNav="create"
      crumbs={[{ label: "创建", to: "/create/suite" }, { label: "A+详情" }]}
      fullHeight
      statusText={status}
      statusTone={processing ? "running" : "pass"}
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto text-sm lg:grid-cols-[68px_390px_minmax(0,1fr)] lg:overflow-hidden">
        <CreateToolsNav activeTool="aplus" />
        <AplusConfigPanel
          config={config}
          profiles={profiles}
          images={suiteId || draft.uploadSuiteId ? images : pending.images.length ? pending.images : images}
          reorder={!suiteId && !draft.uploadSuiteId ? pending.reorder : undefined}
          busy={busy}
          blocked={configBlocked}
          submitting={plan.isPending}
          aiWriting={write.isPending}
          aiWrite={draft.aiWrite}
          stale={stale}
          awaitingConfirmation={awaiting}
          onChange={updateConfig}
          onUpload={files => { if (!busy && files.length) upload.mutate(files); }}
          onUploadError={setNotice}
          onRemove={preview => remove.mutate(preview)}
          onAiWrite={aiWrite}
          onUndoAiWrite={undoAiWrite}
          onSubmit={startPlan}
          onViewPlan={() => { resultsRef.current?.scrollTo({ top: 0 }); resultsRef.current?.scrollIntoView({ block: "start" }); }}
        />
        <main className="min-w-0 p-5 lg:overflow-y-auto" ref={resultsRef}>
          <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              {editingName ? (
                <form className="flex items-center gap-2 [&_button]:shrink-0" onSubmit={(event) => { event.preventDefault(); rename.mutate(); }}>
                  <Input aria-label="任务名" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} autoFocus />
                  <Button type="submit" disabled={busy || !name.trim()}>保存</Button>
                  <Button variant="outline" type="button" onClick={() => setEditingName(false)}>取消</Button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="m-0 text-lg wrap-anywhere">{state?.suite.name ?? "A+详情结果"}</h2>
                  {badgeText && (
                    <Badge variant={failed ? "warning" : running ? "secondary" : "success"} data-status={state?.pipeline?.status}>
                      {badgeText}
                    </Badge>
                  )}
                  {state && <Button variant="outline" type="button" disabled={busy} onClick={() => { setName(state.suite.name); setEditingName(true); }}>改名</Button>}
                </div>
              )}
              {batchMeta && <small className="text-xs text-muted-foreground">{batchMeta}</small>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <GenerationHistoryButton disabled={Boolean(action)} onClick={() => setHistoryOpen(true)} />
              {state && <Button variant="ghost" className="text-destructive" type="button" disabled={busy} onClick={deleteBatch}>删除批次</Button>}
              <Button variant="outline" type="button" disabled={Boolean(action)} onClick={() => { if (suiteId) void cache.invalidate(suiteId); pending.clear(); setNotice(""); onNew(); }}>＋ 新建</Button>
            </div>
          </header>
          {pending.storageError && <p role="alert">{pending.storageError}</p>}
          {notice && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-accent px-3 py-2 text-accent-foreground" role="status">
              <span><ModelSettingsMessage message={notice} /></span>
              <Button variant="ghost" size="icon" type="button" aria-label="关闭提示" onClick={() => setNotice("")}>×</Button>
            </div>
          )}
          {batch.error && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-amber-50 p-3 text-amber-900" role="alert">
              <p>{message(batch.error)} {loadFailed && configBlocked}</p>
              <Button variant="outline" type="button" onClick={() => void batch.refetch()}>重新读取</Button>
            </div>
          )}
          {loading && <p role="status">正在读取 A+ 批次…</p>}
          {!suiteId && !loading && <AplusEmptyState />}
          {running && (
            <StudioProgressBar
              headline={planning ? "正在分析商品原图与卖点，规划 A+ 详情策划方案…"
                : total > 0 ? `正在生成 A+ 详情图片（已完成 ${completed}/${total} 张）…` : "正在生成 A+ 详情图片…"}
              percent={planning ? 25 : Math.round(38 + (total > 0 ? Math.min(1, completed / total) : 0) * 60)}
              progressLabel="A+详情生成进度"
              stepsLabel="A+详情阶段进度"
              steps={[
                { key: "aplus_planning", index: "1", label: "策划方案", state: planning ? "active" : "done" },
                { key: "awaiting_confirmation", index: "2", label: "确认方案", state: planning ? "pending" : "done" },
                { key: "image_generating", index: "3", label: `生成图片 (${completed}/${total})`, state: planning ? "pending" : "active" },
              ]}
            />
          )}
          {failed && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-amber-50 p-3 text-amber-900" role="alert">
              <p><ModelSettingsMessage code={state.pipeline?.errorCode ?? undefined} message={state.pipeline?.errorMessage ?? (planningFailed ? "方案规划失败。" : "部分图片未生成。")} /></p>
              {planningFailed && stale ? (
                <small>配置已变更，请重新规划。</small>
              ) : (
                <Button variant="outline" type="button" disabled={busy || !!draft.job} onClick={() => resume.mutate()}>{planningFailed ? "重试规划" : "继续出图"}</Button>
              )}
            </div>
          )}
          {awaiting && (
            <AplusPlanReview
              globalPlan={state.globalPlan}
              modules={planModules}
              language={state.inputSnapshot?.language ?? config.language}
              stale={stale}
              busy={busy || confirmBlocked}
              blocked={!canPlan}
              edited={Boolean(draft.planEdits)}
              onChange={(planEdits) => commitDraft({ ...currentDraft(), planEdits })}
              onSave={() => save.mutate()}
              onConfirm={() => { if (!busy && !stale && !confirmBlocked) confirmation.mutate(); }}
              onReplan={startPlan}
            />
          )}
          {state?.pipeline?.status === "completed" && <p className="my-3 text-sm font-medium text-emerald-700" role="status">已完成 · {state.progress.completed} 张</p>}
          {state && state.cards.length > 0 && (
            <AplusResultCards
              suiteId={state.suite.id}
              suiteName={state.suite.name}
              cards={state.cards}
              sizes={batchSizes}
              disabled={busy}
              job={draft.job}
              onJob={(job) => commitDraft({ ...currentDraft(), job })}
              refresh={refresh}
              onNotice={setNotice}
            />
          )}
        </main>
        <GenerationHistoryDrawer
          origin="aplus"
          open={historyOpen}
          currentSuiteId={suiteId}
          onClose={() => setHistoryOpen(false)}
          onSelect={(id) => {
            setHistoryOpen(false);
            if (suiteId && suiteId !== id) void cache.invalidate(suiteId);
            void cache.refresh(id);
            if (id !== suiteId) void navigate({ to: "/create/aplus", search: { suite: id } });
          }}
        />
      </div>
    </AppShell>
  );
}
