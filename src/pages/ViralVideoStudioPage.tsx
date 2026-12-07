import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { productCardsApi } from "../api/client";
import { createGenerationActions } from "../api/http";
import { viralVideoApi, type ViralBatchState } from "../api/viral-video";
import { AppShell } from "../components/AppShell";
import { toSelectedProductCardSummary } from "../components/product-card-picker/types";
import { CreateToolsNav } from "../features/create/CreateToolsNav";
import { HookLibraryPanel } from "../features/viral-video/hooks/HookLibraryPanel";
import { ViralVideoConfigPanel } from "../features/viral-video/ViralVideoConfigPanel";
import {
  freshDraft,
  originals,
  readDraft,
  saveDraft,
  subscribeDraft,
  type Draft,
} from "../features/viral-video/viral-video-draft-store";
import { usePolling } from "../hooks/usePolling";
import "../components/suite-studio/studio.css";
import "../features/viral-video/studio.css";

const sendGeneration = createGenerationActions();
const root = "/create/viral-video";
interface Props {
  suiteId?: string;
  productCardId?: string;
  navigate(path: string): void;
}

export default function ViralVideoStudioPage({ suiteId, productCardId, navigate }: Props) {
  const draft = useSyncExternalStore(subscribeDraft, readDraft);
  const mounted = useRef(false);
  const results = useRef<HTMLElement>(null);
  const activeSuite = suiteId || (!productCardId && draft.suiteId) || undefined;
  const [batch, setBatch] = useState<ViralBatchState>();
  const [batchError, setBatchError] = useState("");
  const [tab, setTab] = useState<"result" | "library">(activeSuite ? "result" : "library");
  const [generation, resetPanel] = useState(0);
  const [busy, setBusy] = useState("");
  const [loadingCard, setLoadingCard] = useState(Boolean(productCardId));
  const [notice, setNotice] = useState("");
  const [publicStorage, setPublicStorage] = useState<boolean>();
  const patch = useCallback((value: Partial<Draft>) => {
    if (!mounted.current) return;
    saveDraft({ ...readDraft(), ...value });
  }, []);
  useEffect(() => {
    mounted.current = true;
    document.title = "爆款视频 · PicAgent";
    const abort = new AbortController();
    viralVideoApi
      .health(abort.signal)
      .then((result) => setPublicStorage(result.publicMediaStorageEnabled))
      .catch((err) => {
        if (!abort.signal.aborted) setNotice(err.message);
      });
    return () => {
      mounted.current = false;
      abort.abort();
    };
  }, []);
  useEffect(() => {
    if (suiteId) patch({ suiteId });
    if (!productCardId) return;
    let active = true;
    patch({ card: null, undoText: null, suiteId });
    productCardsApi
      .get(productCardId)
      .then((card) => {
        if (!active) return;
        if (card.status === "published") patch({ card: toSelectedProductCardSummary(card) });
        else setNotice("指定商品卡已归档，请重新选择。");
      })
      .catch((err) => {
        if (active) setNotice(err.message);
      })
      .finally(() => {
        if (active) setLoadingCard(false);
      });
    return () => {
      active = false;
    };
  }, [suiteId, productCardId, patch]);
  useEffect(() => {
    if (activeSuite) setTab("result");
  }, [activeSuite]);
  usePolling(
    async (signal) => {
      const next = await viralVideoApi.state(activeSuite!, signal);
      if (!signal.aborted) setBatch(next);
    },
    {
      enabled: Boolean(activeSuite) && !batchError && (!batch || batch.run.status === "running"),
      initialDelayMs: 0,
      intervalMs: 3000,
      onError: (err) => setBatchError(err instanceof Error ? err.message : "读取批次失败"),
    },
    [activeSuite],
  );
  async function perform(label: string, action: () => Promise<void>) {
    if (busy || loadingCard) return;
    setBusy(label);
    setNotice("");
    try {
      await action();
    } catch (err) {
      if (mounted.current) setNotice(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      if (mounted.current) setBusy("");
    }
  }
  function reset() {
    const next = freshDraft();
    for (const image of draft.images) void originals.deleteBlob(image.id);
    saveDraft(next);
    setBatch(undefined);
    setBatchError("");
    setTab("library");
    setNotice("");
    resetPanel((n) => n + 1);
    navigate(root);
  }
  let status = activeSuite ? "正在读取批次…" : "提交后可在这里查看批次进度。";
  if (batch) {
    const labels: Record<string, string> = {
      running: batch.run.currentPhase === "viral_scripting" ? "正在编排分镜…" : "正在生成视频…",
      completed: "生成完成",
      partial_failed: "部分视频生成失败",
      failed: "生成失败",
    };
    status = batch.run.errorMessage || labels[batch.run.status] || "批次已结束";
  }
  return (
    <AppShell
      activeNav="create"
      navigate={navigate}
      crumbs={[{ label: "创建", to: "/create/suite" }, { label: "爆款视频" }]}
      fullHeight
      className="ss-shell"
    >
      <div className="ss-layout vv-layout">
        <CreateToolsNav activeTool="viral-video" navigate={navigate} />
        <ViralVideoConfigPanel
          key={generation}
          draft={draft}
          patch={patch}
          busy={busy || (loadingCard ? "正在读取商品卡…" : "")}
          notice={notice}
          storageEnabled={publicStorage}
          perform={perform}
          preferences={() => navigate("/settings/preferences")}
          openLibrary={() => {
            setTab("library");
            if (window.matchMedia("(max-width: 680px)").matches) results.current?.scrollIntoView({ block: "start" });
          }}
          submit={async (input) => {
            const submitted = draft;
            const next = await sendGeneration(
              "viral-video",
              {
                ...submitted,
                resolution: input.resolution,
                durationSeconds: input.durationSeconds,
                platformRatio: input.platformRatio,
              },
              (key) => viralVideoApi.start(input, key),
            );
            if (!mounted.current) {
              if (readDraft() === submitted) saveDraft({ ...submitted, suiteId: next.suiteId });
              return;
            }
            patch({ suiteId: next.suiteId });
            setBatch(next);
            setTab("result");
            navigate(root + "/" + next.suiteId);
          }}
        />
        <main ref={results} className="ss-results vv-results">
          <header>
            <div className="vv-row" aria-label="工作区视图">
              <button aria-pressed={tab === "result"} onClick={() => setTab("result")}>
                当前结果
              </button>
              <button aria-pressed={tab === "library"} onClick={() => setTab("library")}>
                开头钩子库
              </button>
            </div>
            <button disabled={Boolean(busy) || loadingCard} onClick={reset}>
              ＋ 新建
            </button>
          </header>
          {tab === "library" ? (
            <HookLibraryPanel key={generation} value={draft.hook} onChange={(hook) => patch({ hook })} />
          ) : (
            <section className="vv-batch" aria-live="polite">
              <h2>{batch?.name ?? "当前结果"}</h2>
              {batchError ? (
                <p role="alert">
                  {batchError} <button onClick={() => setBatchError("")}>重新读取批次</button>
                </p>
              ) : (
                <p>{status}</p>
              )}
              {batch && batch.totalCount > 0 && (
                <p>
                  已完成 {batch.completedCount} / {batch.totalCount} 条
                </p>
              )}
            </section>
          )}
        </main>
      </div>
    </AppShell>
  );
}
