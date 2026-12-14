import { useNavigate } from "@tanstack/react-router";
import { createGenerationActions } from "../api/client";
import { useGuestPreview } from "../components/GuestPreviewEmptyState";
import { createTextStorageStore } from "../lib/draft-storage";
import { scopedStorage } from "../lib/draft-scope";
import { useDraftScope } from "../context/DraftBoundary";
import { ModelSettingsMessage } from "./shared";
import { useEffect, useLayoutEffect, useState } from "react";
import { useStore } from "zustand";
import { useMutation } from "@tanstack/react-query";
import { Button } from "../components/shadcn/button";
import { useProduct } from "../features/products/product-queries";
import { useReplicaCache, useReplicaState } from "../features/replica/replica-queries";
import { defaultImageOptions } from "@picagent/shared/model-settings";
import { useModelSettings } from "../context/AppConfigContext";
import { AppShell } from "../components/AppShell";
import {
  GenerationHistoryButton, GenerationHistoryDrawer,
  type GenerationHistoryFeedItem,
} from "../components/generation-history/GenerationHistoryDrawer";
import { toSelectedProductCardSummary } from "../components/product-card-picker/types";
import { currentImageOptions, message } from "../components/suite-studio/studio";
import { CreateToolsNav } from "../features/create/CreateToolsNav";
import { ReplicaBatchPreview } from "../features/replica/ReplicaBatchPreview";
import { ReplicaConfigPanel } from "../features/replica/ReplicaConfigPanel";
import { ReplicaEmptyState } from "../features/replica/ReplicaEmptyState";
import {
  createReplicaWorkspace, REPLICA_LAST_SUITE_STORAGE_KEY,
} from "../features/replica/replica-draft-store";
import {
  allowedReplicaSizes,
  defaultReplicaSize,
  getReplicaSubmitState,
  INITIAL_REPLICA_CONFIG,
  REPLICA_CLONE_LEVEL_LABELS,
  REPLICA_SCENE_LABELS,
  replicaApi,
  type ReplicaCloneLevel,
  type ReplicaConfigDraft,
  type ReplicaSceneType,
} from "../features/replica/replica-types";

export function ReplicaStudioPage({
  suiteId,
  initialProductCardId,
}: {
  suiteId?: string;
  initialProductCardId?: string;
}) {
  const navigate = useNavigate();
  const scope = useDraftScope();
  const { allowAction, guest } = useGuestPreview();
  const [workspace] = useState(() => createReplicaWorkspace(scope));
  const [submitGeneration] = useState(createGenerationActions);
  const [lastSuite] = useState(() => createTextStorageStore({
    storage: scopedStorage(scope), key: REPLICA_LAST_SUITE_STORAGE_KEY,
  }));
  const draft = useStore(workspace);
  const { references, products, config, refNotice, productNotice } = draft;

  const { modelSettings, error: settingsError } = useModelSettings();
  const imageOptions = modelSettings?.preferences.image ? currentImageOptions(modelSettings) : defaultImageOptions("", { preview: scope !== "offline" });
  const [pageNotice, setPageNotice] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoreId, setRestoreId] = useState(() => suiteId || initialProductCardId ? null : lastSuite.read());
  const id = guest ? undefined : suiteId ?? (initialProductCardId ? undefined : restoreId ?? undefined);
  const cache = useReplicaCache(scope);
  const batch = useReplicaState(scope, id);
  const currentState = batch.data;
  const loadingBatch = !!id && batch.isPending;
  const batchError = suiteId && batch.error ? message(batch.error) : "";

  useEffect(() => {
    const previous = document.title;
    document.title = "爆品图复刻 · PicAgent";
    return () => {
      document.title = previous;
      workspace.releasePreviews();
    };
  }, [workspace]);

  useEffect(() => {
    if (!id) return;
    if (currentState?.suite.origin === "replica") {
      lastSuite.write(id);
      if (!suiteId) void navigate({ to: "/create/replica", search: { suite: id }, replace: true });
      else setRestoreId(null);
    } else if (batch.error || currentState) {
      if (lastSuite.read() === id) lastSuite.remove();
      setRestoreId(null);
    }
  }, [batch.error, currentState, id, lastSuite, navigate, suiteId]);

  // Only bind a deep link when entering it. A later manual picker choice wins.
  useLayoutEffect(() => {
    if (!initialProductCardId || suiteId) return;
    workspace.updateConfig({ productCardId: initialProductCardId, productCardSummary: null });
    setPageNotice("");
  }, [workspace, initialProductCardId, suiteId]);

  const cardId = config.productCardSummary ? undefined : config.productCardId ?? undefined;
  const card = useProduct(cardId);
  useEffect(() => {
    if (!cardId || card.isFetching || (!card.data && !card.error)) return;
    if (workspace.getState().config.productCardId !== cardId) return;
    if (card.data?.status === "published" && !card.error) {
      workspace.updateConfig({ productCardSummary: toSelectedProductCardSummary(card.data) });
    } else {
      workspace.updateConfig({ productCardId: null, productCardSummary: null });
      setPageNotice(card.data?.status === "archived"
        ? `商品信息卡「${card.data.name}」已归档，无法用于新建复刻，请重新选择或手动填写。`
        : "未找到指定的商品信息卡，请重新选择或手动填写。");
    }
  }, [cardId, card.data, card.error, card.isFetching, workspace]);

  const sizes = allowedReplicaSizes(imageOptions);
  const effectiveConfig: ReplicaConfigDraft = {
    ...config,
    size: sizes.includes(config.size) ? config.size : defaultReplicaSize(sizes),
    ratio:
      config.ratio === "reference" || imageOptions.aspectRatios.includes(config.ratio)
        ? config.ratio
        : "reference",
  };

  function startNew() {
    if (id) void cache.invalidate(id);
    lastSuite.remove();
    setRestoreId(null);
    workspace.clearDraft();
    setPageNotice("");
    void navigate({ to: "/create/replica" });
  }

  function handleBatchDeleted(deletedId: string) {
    lastSuite.remove();
    setRestoreId(null);
    setPageNotice("已删除复刻批次。");
    void navigate({ to: "/create/replica", replace: true }).then(() => cache.remove(deletedId));
  }

  function handleSelectHistory(next: string) {
    setHistoryOpen(false);
    setPageNotice("");
    if (id && next !== id) void cache.invalidate(id);
    void cache.refresh(next);
    if (next !== suiteId) void navigate({ to: "/create/replica", search: { suite: next } });
  }

  const create = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const validRefs = references.filter(item => item.status === "ready");
      const readyProducts = products.filter(item => item.status === "ready");
      const payload = {
        references: validRefs.map((item) => ({
          filename: item.filename,
          mimeType: item.mimeType,
          bytesBase64: item.bytesBase64,
          remark: item.remark.trim(),
        })),
        products: readyProducts.map((item) => ({
          filename: item.filename,
          mimeType: item.mimeType,
          bytesBase64: item.bytesBase64,
        })),
        sceneType: effectiveConfig.sceneType,
        cloneLevel: effectiveConfig.cloneLevel,
        unifiedRequirement: effectiveConfig.unifiedRequirement.trim(),
        productInfo: effectiveConfig.productInfo.trim(),
        ...(effectiveConfig.productCardId ? { productCardId: effectiveConfig.productCardId } : {}),
        styleUnified: validRefs.length >= 2 ? effectiveConfig.styleUnified : false,
        language: effectiveConfig.language,
        ratio: effectiveConfig.ratio,
        size: effectiveConfig.size,
      };
      // Hashes identify the input files without retaining their base64 data after a failed request.
      const signature = {
        ...payload,
        references: validRefs.map(({ sha256, remark, filename, mimeType }) => [sha256, remark.trim(), filename, mimeType]),
        products: readyProducts.map(({ sha256, filename, mimeType }) => [sha256, filename, mimeType]),
      };
      return submitGeneration("create", signature, key => replicaApi.create(payload, key));
    },
    onMutate() {
      setPageNotice("");
      return workspace.trackDraft();
    },
    onError: error => setPageNotice(message(error)),
    // Persist success even if the user switched tools. Navigation is observer-only.
    onSuccess({ suiteId }, _, unchanged) {
      if (unchanged()) {
        workspace.clearDraft();
        lastSuite.write(suiteId);
      }
      return cache.refresh(suiteId);
    },
  });
  const submitting = create.isPending;
  function handleSubmit() {
    if (!allowAction() || !getReplicaSubmitState(references, products, effectiveConfig, submitting).canSubmit) return;
    create.mutate(undefined, {
      onSuccess: result => {
        void navigate({ to: "/create/replica", search: { suite: result.suiteId } });
      },
    });
  }

  function renderHistoryMeta(item: GenerationHistoryFeedItem) {
    const cfg = item.pipeline?.config;
    const sceneCode = typeof cfg?.sceneType === "string" ? cfg.sceneType : "";
    const levelCode = typeof cfg?.cloneLevel === "string" ? cfg.cloneLevel : "";
    const sceneLabel =
      sceneCode && Object.prototype.hasOwnProperty.call(REPLICA_SCENE_LABELS, sceneCode)
        ? REPLICA_SCENE_LABELS[sceneCode as ReplicaSceneType]
        : "";
    const levelLabel =
      levelCode && Object.prototype.hasOwnProperty.call(REPLICA_CLONE_LEVEL_LABELS, levelCode)
        ? REPLICA_CLONE_LEVEL_LABELS[levelCode as ReplicaCloneLevel]
        : "";
    const text = [sceneLabel, levelLabel].filter(Boolean).join(" · ");
    return text ? <span>{text}</span> : null;
  }

  const externalError = settingsError ?? (currentState ? batch.error : null);
  const [dismissed, setDismissed] = useState<unknown>(null);
  const notice = pageNotice || (externalError && externalError !== dismissed ? message(externalError) : "");
  const isRunning = submitting || currentState?.pipeline?.status === "running";
  const configDirty =
    references.length > 0 ||
    products.length > 0 ||
    config.sceneType !== INITIAL_REPLICA_CONFIG.sceneType ||
    config.cloneLevel !== INITIAL_REPLICA_CONFIG.cloneLevel ||
    config.unifiedRequirement !== INITIAL_REPLICA_CONFIG.unifiedRequirement ||
    config.productInfo !== INITIAL_REPLICA_CONFIG.productInfo ||
    config.productCardId !== INITIAL_REPLICA_CONFIG.productCardId ||
    config.styleUnified !== INITIAL_REPLICA_CONFIG.styleUnified ||
    config.language !== INITIAL_REPLICA_CONFIG.language ||
    config.ratio !== INITIAL_REPLICA_CONFIG.ratio ||
    config.size !== INITIAL_REPLICA_CONFIG.size;

  return (
    <AppShell
      activeNav="create"
      crumbs={[{ label: "创建", to: "/create/suite" }, { label: "爆品图复刻" }]}
      fullHeight
      statusText={isRunning ? "复刻进行中" : "工作台就绪"}
      statusTone={isRunning ? "running" : "pass"}
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto text-sm lg:grid-cols-[68px_390px_minmax(0,1fr)] lg:overflow-hidden min-[700px]:max-lg:grid-cols-[265px_minmax(0,1fr)] min-[700px]:max-lg:grid-rows-[auto_minmax(0,1fr)] min-[700px]:max-lg:[&>nav]:col-span-2 min-[700px]:max-lg:[&_fieldset]:overflow-y-auto">
        <CreateToolsNav activeTool="replica" />
        <ReplicaConfigPanel
          references={references}
          products={products}
          config={effectiveConfig}
          imageOptions={imageOptions}
          submitting={submitting}
          refNotice={refNotice}
          productNotice={productNotice}
          onAddReferences={workspace.addReferences}
          onRemoveReference={workspace.removeReference}
          onMoveReference={workspace.moveReference}
          onUpdateReferenceRemark={workspace.updateReferenceRemark}
          onAddProductFiles={workspace.addProductFiles}
          onRemoveProduct={workspace.removeProduct}
          onMoveProduct={workspace.moveProduct}
          onUpdateConfig={workspace.updateConfig}
          onSubmit={handleSubmit}
          onError={setPageNotice}
        />
        <main className="min-w-0 p-5 lg:overflow-y-auto min-[700px]:overflow-y-auto">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="m-0 text-lg">复刻结果</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <GenerationHistoryButton disabled={submitting} onClick={() => setHistoryOpen(true)} />
              {(suiteId || currentState || configDirty) && (
                <Button variant="outline" type="button" disabled={submitting} onClick={startNew}>
                  ＋ 新建复刻
                </Button>
              )}
            </div>
          </div>

          {notice && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-amber-50 p-3 text-amber-900" role="alert">
              <ModelSettingsMessage message={notice} />
              <Button variant="outline" type="button" onClick={() => { setPageNotice(""); setDismissed(externalError); }} aria-label="关闭提示">
                ×
              </Button>
            </div>
          )}

          {!currentState &&
            (loadingBatch ? (
              <p role="status">正在读取复刻批次…</p>
            ) : batchError ? (
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3 rounded-lg bg-amber-50 p-3 text-amber-900" data-batch-error>
                <p>{batchError}</p>
                <Button variant="outline"
                  type="button"
                  onClick={() => void batch.refetch()}
                >
                  重试加载
                </Button>
              </div>
            ) : (
              <ReplicaEmptyState />
            ))}

          {currentState && (
            <ReplicaBatchPreview
              key={currentState.suite.id}
              state={currentState}
              refresh={cache.refresh}
              onDelete={handleBatchDeleted}
            />
          )}
        </main>
      </div>

      <GenerationHistoryDrawer
        origin="replica"
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onSelect={handleSelectHistory}
        currentSuiteId={id}
        renderMeta={renderHistoryMeta}
      />
    </AppShell>
  );
}
