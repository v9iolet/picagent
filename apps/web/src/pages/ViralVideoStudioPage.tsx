import { useNavigate } from "@tanstack/react-router";
import { useDraftScope, useStudioStore } from "../context/DraftBoundary";
import { useGuestPreview, GuestPreviewEmptyState } from "../components/GuestPreviewEmptyState";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { productCardsApi } from "../api/client";
import { createGenerationActions } from "../api/http";
import { viralVideoApi } from "../api/viral-video";
import { AppShell } from "../components/AppShell";
import { toSelectedProductCardSummary } from "../components/product-card-picker/types";
import { CreateToolsNav } from "../features/create/CreateToolsNav";
import { HookLibraryPanel } from "../features/viral-video/hooks/HookLibraryPanel";
import { ViralVideoConfigPanel } from "../features/viral-video/ViralVideoConfigPanel";
import {
  VideoDraftContext, createVideoDraftStore,
  type Draft,
} from "../features/viral-video/viral-video-draft-store";
import { ViralVideoResultPanel } from "../features/viral-video/ViralVideoResultPanel";
import "../components/suite-studio/studio.css";
import "../features/viral-video/studio.css";

const sendGeneration = createGenerationActions();
const root = "/create/viral-video";
interface Props {
  suiteId?: string;
  productCardId?: string;
}

export default function ViralVideoStudioPage({ suiteId, productCardId }: Props) {
  const navigate = useNavigate();
  const scope = useDraftScope();
  const store = useStudioStore("viral-video", () => createVideoDraftStore(scope));
  const { clearDraft, clearDraftSuiteId, readDraft, saveDraft, subscribeDraft } = store;
  const { guest, allowAction } = useGuestPreview();
  const draft = useSyncExternalStore(subscribeDraft, readDraft);
  const mounted = useRef(false);
  const results = useRef<HTMLElement>(null);
  const activeSuite = suiteId || (!productCardId && draft.suiteId) || undefined;
  const activeSuiteRef = useRef(activeSuite);
  activeSuiteRef.current = activeSuite;
  const busyRef = useRef(false);
  const [healthAttempt, setHealthAttempt] = useState(0);
  const [healthError, setHealthError] = useState("");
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
    setHealthError("");
    if (!guest) viralVideoApi
      .health(abort.signal)
      .then((result) => setPublicStorage(result.publicMediaStorageEnabled))
      .catch((err) => {
        if (!abort.signal.aborted) setHealthError(err.message);
      });
    return () => {
      mounted.current = false;
      abort.abort();
    };
  }, [healthAttempt]);
  useEffect(() => {
    setLoadingCard(Boolean(productCardId));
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
    setTab(activeSuite ? "result" : "library");
  }, [activeSuite]);
  async function perform(label: string, action: () => Promise<void>) {
    if (busyRef.current || loadingCard) return;
    busyRef.current = true;
    setBusy(label);
    setNotice("");
    try {
      await action();
    } catch (err) {
      if (mounted.current) setNotice(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy("");
    }
  }
  function reset() {
    clearDraft();
    setTab("library");
    setNotice("");
    resetPanel((n) => n + 1);
    void navigate({ to: root });
  }
  function handleDeleted(deletedSuiteId: string) {
    clearDraftSuiteId(deletedSuiteId);
    if (!mounted.current || activeSuiteRef.current !== deletedSuiteId) return;
    setTab("library");
    setNotice("");
    void navigate({ to: root });
  }
  return (
    <VideoDraftContext.Provider value={store}><AppShell
      activeNav="create"
      crumbs={[{ label: "创建", to: "/create/suite" }, { label: "爆款视频" }]}
      fullHeight
      className="ss-shell"
    >
      <div className="ss-layout vv-layout">
        <CreateToolsNav activeTool="viral-video" />
        <ViralVideoConfigPanel
          key={generation}
          draft={draft}
          patch={patch}
          busy={busy || (loadingCard ? "正在读取商品卡…" : "")}
          notice={notice}
          healthRetry={healthError ? () => setHealthAttempt((n) => n + 1) : undefined}
          storageEnabled={publicStorage}
          perform={perform}
          openLibrary={() => {
            setTab("library");
            if (window.matchMedia("(max-width: 680px)").matches)
              results.current?.scrollIntoView({ block: "start" });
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
            setTab("result");
            void navigate({ to: "/create/viral-video/$suiteId", params: { suiteId: next.suiteId } });
          }}
        />
        <main ref={results} className="ss-results vv-results">
          <ViralVideoResultPanel
            key={activeSuite ?? generation}
            suiteId={activeSuite}
            tab={tab}
            setTab={setTab}
            disabled={Boolean(busy) || loadingCard}
            reset={reset}
            onDeleted={handleDeleted}
            select={(id) => void navigate({ to: "/create/viral-video/$suiteId", params: { suiteId: id } })}
            library={guest ? <><button onClick={() => allowAction()}>管理/新增钩子</button><GuestPreviewEmptyState name="开头钩子库" description="管理并复用自己的视频开场素材。" /></> : <HookLibraryPanel value={draft.hook} onChange={(hook) => patch({ hook })} />}
          />
        </main>
      </div>
    </AppShell></VideoDraftContext.Provider>
  );
}
