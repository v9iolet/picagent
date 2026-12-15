import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useStore } from "zustand";
import { defaultImageOptions } from "@picagent/shared/model-settings";
import { productNameFor } from "@picagent/shared/product-name";
import { createIdempotencyKey, suiteApi } from "../api/client";
import { AppShell } from "../components/AppShell";
import { useGuestPreview } from "../components/GuestPreviewEmptyState";
import { GenerationHistoryButton, GenerationHistoryDrawer } from "../components/generation-history/GenerationHistoryDrawer";
import { toSelectedProductCardSummary } from "../components/product-card-picker/types";
import { Button } from "../components/shadcn/button";
import { BatchResults } from "../components/suite-studio/BatchResults";
import { ConfigPanel } from "../components/suite-studio/ConfigPanel";
import { SuiteEmptyState } from "../components/suite-studio/SuiteEmptyState";
import { createSuiteWorkspaceStore, isConfigDirty } from "../components/suite-studio/suite-draft-store";
import { useLatestSuite, useSuiteCache, useSuiteState } from "../components/suite-studio/suite-queries";
import { currentImageOptions, fromRun, initialConfig, message, studioApi, updateSuiteConfig, type Config } from "../components/suite-studio/studio";
import { modelSettingsReadNotice, useModelSettings, usePlatforms } from "../context/AppConfigContext";
import { useDraftScope } from "../context/DraftBoundary";
import { CreateToolsNav } from "../features/create/CreateToolsNav";
import { useProduct } from "../features/products/product-queries";
import { uploadOriginals, usePendingOriginals } from "../hooks/usePendingOriginals";
import { scopedStorage } from "../lib/draft-scope";
import { queryKeys } from "../lib/query";
import { ModelSettingsMessage } from "./shared";

async function compressForWriting(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("图片压缩失败，请重新选择原图。");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally { bitmap.close(); }
}

export function SuiteStudioPage({ suiteId, initialProductCardId }: { suiteId?: string; initialProductCardId?: string }) {
  const navigate = useNavigate();
  const scope = useDraftScope();
  const client = useQueryClient();
  const cache = useSuiteCache(scope);
  const { guest, allowAction } = useGuestPreview();
  const pending = usePendingOriginals("suite-studio");
  const [workspace] = useState(() => createSuiteWorkspaceStore(scopedStorage(scope), scope));
  const draft = useStore(workspace.store);
  const [notice, setNotice] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [blank, setBlank] = useState(false);
  const { excluded, supplements } = useStore(workspace.selection);
  useEffect(() => () => { workspace.selection.reset(); }, [workspace]);
  const { platforms, error: platformError } = usePlatforms();
  const settings = useModelSettings();
  const { modelSettings } = settings;
  const options = modelSettings?.preferences.image ? currentImageOptions(modelSettings)
    : defaultImageOptions("", { preview: scope !== "offline" });
  const defaultPlatform = platforms.find(p => p.name === "Amazon")?.code ?? platforms[0]?.code ?? "";

  const binding = !suiteId ? initialProductCardId : undefined;
  const [restoreId, setRestoreId] = useState(() => suiteId || binding ? null : draft.activeSuiteId);
  const target = guest ? undefined : suiteId ?? (binding ? undefined : draft.activeSuiteId ?? undefined);
  const discover = !target && !binding && !guest && !blank && !pending.entries.length &&
    !draft.hasLocalConfigEdits && !isConfigDirty(draft.config);
  const latest = useLatestSuite(scope, discover);
  const id = target ?? (discover ? latest.data ?? undefined : undefined);
  const batch = useSuiteState(scope, id);
  const state = batch.data;
  const generated = !!(state?.pipeline || state?.cards.length);
  const images = state?.inputImages.filter(image => !excluded.includes(image.id)) ?? [];
  const [cachedAtEntry] = useState(() => !!target && !!client.getQueryData(queryKeys.suite(scope, target)));
  const hydrated = useRef<string | undefined>(undefined);

  // A product deep link starts a fresh configuration. Subsequent picker changes win.
  useLayoutEffect(() => {
    if (!binding) return;
    hydrated.current = undefined;
    workspace.clear();
    workspace.updateConfig({ ...initialConfig, productCardId: binding });
    setRestoreId(null);
    setNotice("");
  }, [binding, workspace]);

  useLayoutEffect(() => {
    if (!id || !state) return;
    if (hydrated.current !== id) {
      hydrated.current = id;
      workspace.selection.reset();
      const saved = workspace.getSnapshot();
      // An uploaded draft has no pipeline config. Generated batches use their
      // snapshot on a cold load, and retain local edits across SPA navigation.
      if (saved.configSuiteId === id && (!generated || (cachedAtEntry && saved.hasLocalConfigEdits))) {
        workspace.setActiveSuite(id, { clone: generated });
      } else {
        workspace.hydrateFromServer(id, fromRun(state.pipeline), generated);
      }
    }
    if (!suiteId && restoreId === id) {
      setRestoreId(null);
      void navigate({ to: "/create/suite/$suiteId", params: { suiteId: id }, replace: true });
    }
  }, [id, state, generated, workspace, cachedAtEntry, suiteId, restoreId, navigate]);

  useEffect(() => {
    if (!batch.error || state || !id || suiteId) return;
    if (restoreId === id) {
      workspace.clear();
      setRestoreId(null);
    } else setBlank(true);
  }, [batch.error, state, id, suiteId, restoreId, workspace]);

  const config = draft.config;
  const cardId = config.productCardId ?? undefined;
  const card = useProduct(cardId, !id || !!state);
  useEffect(() => {
    if (!cardId || card.isFetching || (!card.data && !card.error)) return;
    const current = workspace.store.getState().config;
    if (current.productCardId !== cardId) return;
    if (card.data?.status === "published" && !card.error) {
      workspace.updateConfig({ ...current, productCardSummary: toSelectedProductCardSummary(card.data) }, { markDirty: false });
      return;
    }
    workspace.updateConfig({ ...current, productCardId: null, productCardSummary: null }, { markDirty: false });
    if (card.data?.status === "archived") {
      setNotice(`商品信息卡「${card.data.name}」已归档，请重新选择在用商品卡或手动填写。`);
    } else setNotice("未找到指定的商品信息卡，请重新选择或手动填写。");
  }, [cardId, card.data, card.error, card.isFetching, workspace]);

  const effective = {
    ...(config.platform ? config : updateSuiteConfig(config, { platform: defaultPlatform })),
    size: options.sizes.includes(config.size) ? config.size : options.sizes[0],
    aspectRatio: options.aspectRatios.includes(config.aspectRatio) ? config.aspectRatio : options.aspectRatios[0],
  };
  const patch = (update: Partial<Config>) => {
    const next = updateSuiteConfig(config, update, effective.counts);
    if (guest && !isConfigDirty({ ...next, sellingPoints: next.sellingPoints.trim() }, defaultPlatform)) workspace.clear();
    else workspace.updateConfig(next);
  };

  const route = (suiteId: string) => navigate({ to: "/create/suite/$suiteId", params: { suiteId } });
  const deletedId = useRef<string | undefined>(undefined);
  // Removing an observed query would immediately fetch the deleted batch again.
  useEffect(() => {
    if (deletedId.current && deletedId.current !== id) {
      cache.remove(deletedId.current);
      deletedId.current = undefined;
    }
  }, [cache, id]);

  const startNew = (deleted?: string) => {
    deletedId.current = deleted;
    if (id) void cache.invalidate(id);
    void cache.history();
    setBlank(true);
    setRestoreId(null);
    hydrated.current = undefined;
    pending.clear();
    workspace.clear();
    setNotice("");
    void navigate({ to: "/create/suite", replace: !!deleted });
  };

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      if (generated) {
        workspace.selection.setState(previous => {
          if (images.length + previous.supplements.length + files.length > 6) throw new Error("每个批次最多上传 6 张商品原图。");
          const added = files.map(file => ({
            id: createIdempotencyKey(), file, originalFilename: file.name, thumbnailPreviewUrl: URL.createObjectURL(file),
          }));
          return { supplements: [...previous.supplements, ...added] };
        });
        return;
      }
      if (!id && scope !== "offline") {
        await pending.add(files);
        return;
      }
      const name = config.productCardSummary?.name || productNameFor(undefined, files[0].name);
      const suite = id ?? (await suiteApi.create(name)).id;
      try {
        for (const [index, file] of files.entries()) {
          await suiteApi.upload(suite, file, images.length + index + 1);
        }
      } catch (error) {
        if (!id) await suiteApi.delete(suite).catch(() => undefined);
        else await cache.refresh(suite);
        throw error;
      }
      return suite;
    },
    onError: error => setNotice(message(error)),
  });
  const remove = useMutation({
    mutationFn: async (imageId: string) => {
      if (!id) pending.remove(imageId);
      else if (generated) workspace.selection.setState(previous =>
        previous.supplements.some(item => item.id === imageId)
          ? { supplements: previous.supplements.filter(item => item.id !== imageId) }
          : { excluded: [...previous.excluded, imageId] });
      else {
        await suiteApi.removeInputImage(id, imageId);
        await cache.refresh(id);
      }
    },
    onError: error => setNotice(message(error)),
  });
  const generate = useMutation({
    mutationFn: async () => {
      let source = id;
      let originals = images;
      if (generated && source && supplements.length) {
        const name = effective.productCardSummary?.name || productNameFor(effective.sellingPoints, images[0]?.originalFilename ?? supplements[0].originalFilename);
        const clone = images.length ? { suiteId: source, imageIds: images.map(image => image.id) } : undefined;
        const uploaded = await uploadOriginals(name, supplements.map(item => item.file), clone);
        workspace.hydrateFromServer(uploaded.suiteId, effective, false);
        try {
          return await studioApi.start({ suiteId: uploaded.suiteId }, effective);
        } catch (error) {
          // Keep the uploaded draft available for a retry even when generation fails.
          await route(uploaded.suiteId);
          throw error;
        }
      }
      if (!source) {
        const uploaded = await pending.upload(productNameFor(effective.sellingPoints, pending.entries[0].filename));
        source = uploaded.suiteId;
        originals = uploaded.images;
        // A failed start can be retried against this same uploaded draft and idempotency key.
        workspace.setActiveSuite(source);
        if (binding) await route(source);
        pending.clear();
      }
      if (!generated) {
        const name = effective.productCardSummary?.name || productNameFor(effective.sellingPoints, originals[0].originalFilename);
        await suiteApi.rename(source, name);
      }
      return studioApi.start(generated
        ? { cloneFrom: { suiteId: source, imageIds: originals.map(image => image.id) } }
        : { suiteId: source }, effective);
    },
    onError: error => setNotice(message(error)),
  });

  function submit() {
    if (!allowAction() || generate.isPending) return;
    if (scope !== "offline") {
      const reason = modelSettingsReadNotice(settings) ||
        (!modelSettings?.preferences.image || !modelSettings.preferences.vision ? "请先配置默认视觉与生图模型" : "");
      if (reason) {
        setNotice(reason);
        if (settings.error) void settings.refreshModelSettings();
        return;
      }
    }
    setNotice("");
    generate.mutate(undefined, {
      onSuccess(result) {
        workspace.selection.reset();
        workspace.hydrateFromServer(result.suiteId, effective, true);
        void cache.refresh(result.suiteId);
        if (suiteId !== result.suiteId) void route(result.suiteId);
      },
    });
  }

  const write = useMutation({
    mutationFn: async () => {
      const compressed: string[] = [];
      if (generated || !id) {
        const files = generated ? supplements.map(item => item.file) : await pending.readFiles();
        for (const file of files) compressed.push(await compressForWriting(file));
      }
      return studioApi.aiWrite({
        ...(id && images.length && { suiteId: id, inputImageIds: images.map(image => image.id) }),
        ...(compressed.length && { images: compressed }),
        platform: effective.platform, outputLanguage: effective.outputLanguage,
        draftText: effective.sellingPoints, productCardId: effective.productCardId,
      });
    },
    onError: error => setNotice(message(error)),
  });

  const loading = (!!id && batch.isPending) || (discover && latest.isPending);
  const busy = write.isPending || (loading && !!id) || upload.isPending || generate.isPending || remove.isPending;
  const error = platformError ?? settings.error ?? (discover ? latest.error : null) ?? (state && batch.error);
  const alert = notice || (!generated && pending.storageError) || (error && message(error));
  return <AppShell activeNav="create" crumbs={[{ label: "创建" }, { label: "商品套图" }]} fullHeight inlineModelNotice
    statusText={busy ? "正在处理" : "工作台就绪"} statusTone={busy ? "running" : "pass"}>
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto text-sm lg:grid-cols-[68px_390px_minmax(0,1fr)] lg:overflow-hidden">
      <CreateToolsNav activeTool="suite" />
      <ConfigPanel key={id} config={effective} update={patch} platforms={platforms} options={options}
        images={generated ? [...images, ...supplements] : id ? images : pending.images} reorder={!id ? pending.reorder : undefined}
        busy={busy} historical={generated} generate={submit}
        writing={write.isPending} aiWrite={onSuccess => {
          if (!allowAction() || busy) return;
          if (scope !== "offline") {
            const reason = modelSettingsReadNotice(settings) ||
              (!modelSettings?.preferences.vision ? "请先配置默认视觉模型" : "");
            if (reason) { setNotice(reason); return; }
          }
          setNotice("");
          write.mutate(undefined, { onSuccess: ({ suggestion }) => {
            if (workspace.store.getState().activeSuiteId !== (id ?? null)) return;
            onSuccess(suggestion);
          } });
        }}
        upload={files => {
          setBlank(true);
          setNotice("");
          upload.mutate(files, { onSuccess(suite) {
            if (!suite) return;
            if (suite === id) void cache.refresh(suite);
            else {
              workspace.setActiveSuite(suite);
              void route(suite);
            }
          } });
        }}
        onUploadError={setNotice} remove={image => remove.mutate(image.id)} />
      <main className="min-w-0 p-5 lg:overflow-y-auto">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-lg">生成结果</h2>
          <div className="flex flex-wrap gap-2">
            <GenerationHistoryButton disabled={busy} onClick={() => setHistoryOpen(true)} />
            {(id || cardId || draft.hasLocalConfigEdits || !!pending.entries.length) && (
              <Button variant="outline" disabled={busy} onClick={() => startNew()}>＋ 新建套图</Button>
            )}
          </div>
        </header>
        {alert && <div className="mb-3 flex items-center justify-between rounded-lg bg-amber-50 p-3 text-amber-900" role="alert">
          <ModelSettingsMessage message={alert} />
          {notice && <Button variant="ghost" size="icon" onClick={() => setNotice("")} aria-label="关闭提示">×</Button>}
        </div>}
        {state && generated ? <BatchResults key={state.suite.id} state={state} profiles={platforms}
          sizes={options.sizes} refresh={cache.refresh}
          onEdit={s => {
            workspace.selection.reset();
            workspace.hydrateFromServer(s.suite.id, fromRun(s.pipeline), true);
            if (s.pipeline?.config.productCardId) void client.invalidateQueries({ queryKey: queryKeys.product(scope, s.pipeline.config.productCardId) });
            setNotice("已载入同款配置，生成后将创建新批次。");
            if (!suiteId) void route(s.suite.id);
          }}
          onDelete={startNew} />
          : loading ? <p role="status">正在读取批次…</p>
          : batch.error && suiteId ? <div data-batch-error>
            <p>{message(batch.error)}</p>
            <Button variant="outline" onClick={() => void batch.refetch()}>重试加载</Button>
          </div> : <SuiteEmptyState />}
      </main>
    </div>
    <GenerationHistoryDrawer origin="suite_studio" open={historyOpen} onClose={() => setHistoryOpen(false)}
      currentSuiteId={id} onSelect={next => {
        setNotice("");
        setRestoreId(null);
        workspace.selection.reset();
        workspace.setActiveSuite(next, { resetLocalConfig: true });
        if (next === id && state) workspace.hydrateFromServer(id, fromRun(state.pipeline), generated);
        void cache.refresh(next);
        void route(next);
      }}
      renderMeta={item => {
        const code = item.pipeline?.config.platform;
        return typeof code === "string" && <span>{platforms.find(p => p.code === code)?.name ?? code}</span>;
      }} />
  </AppShell>;
}
