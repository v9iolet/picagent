import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { createGenerationActions } from "../api/http";
import { viralVideoApi } from "../api/viral-video";
import { AppShell } from "../components/AppShell";
import { useGuestPreview, GuestPreviewEmptyState } from "../components/GuestPreviewEmptyState";
import { toSelectedProductCardSummary } from "../components/product-card-picker/types";
import { Button } from "../components/shadcn/button";
import { useDraftScope } from "../context/DraftBoundary";
import { CreateToolsNav } from "../features/create/CreateToolsNav";
import { useProduct } from "../features/products/product-queries";
import { HookLibraryPanel } from "../features/viral-video/hooks/HookLibraryPanel";
import { ViralVideoConfigPanel } from "../features/viral-video/ViralVideoConfigPanel";
import { VideoDraftContext, createVideoDraftStore } from "../features/viral-video/viral-video-draft-store";
import { useVideoHealth } from "../features/viral-video/viral-video-queries";
import { ViralVideoResultPanel } from "../features/viral-video/ViralVideoResultPanel";
import { queryKeys } from "../lib/query";

const root = "/create/viral-video";
interface Props {
  suiteId?: string;
  productCardId?: string;
}

export default function ViralVideoStudioPage({ suiteId, productCardId }: Props) {
  const navigate = useNavigate();
  const scope = useDraftScope();
  const client = useQueryClient();
  const [workspace] = useState(() => createVideoDraftStore(scope));
  const [sendGeneration] = useState(createGenerationActions);
  const { guest, allowAction } = useGuestPreview();
  const draft = useStore(workspace.store);
  const results = useRef<HTMLElement>(null);
  // A late AI suggestion or image read must not replace a newer draft after navigation.
  const patch = useCallback((value: Parameters<typeof workspace.patch>[0]) => {
    if (results.current) workspace.patch(value);
  }, [workspace]);
  const activeSuite = guest ? undefined : suiteId || (!productCardId && draft.suiteId) || undefined;
  const [tab, setTab] = useState<"result" | "library">(activeSuite ? "result" : "library");
  const [generation, resetPanel] = useState(0);
  const [notice, setNotice] = useState("");
  const health = useVideoHealth(scope);
  const binding = useProduct(productCardId);
  const appliedCard = useRef<string | undefined>(undefined);
  const route = (suiteId: string) => navigate({ to: "/create/viral-video/$suiteId", params: { suiteId } });

  useEffect(() => { document.title = "爆款视频 · PicAgent"; }, []);
  useEffect(() => {
    if (suiteId) patch({ suiteId });
    appliedCard.current = undefined;
    if (productCardId) patch({ card: null, undoText: null, suiteId });
  }, [suiteId, productCardId, patch]);
  useEffect(() => {
    if (!productCardId || appliedCard.current === productCardId) return;
    if (binding.data) appliedCard.current = productCardId;
    if (binding.error) setNotice(binding.error.message);
    else if (binding.data?.status === "published") patch({ card: toSelectedProductCardSummary(binding.data) });
    else if (binding.data) setNotice("指定商品卡已归档，请重新选择。");
  }, [productCardId, suiteId, binding.data, binding.error, patch]);
  useEffect(() => {
    setTab(activeSuite ? "result" : "library");
    results.current?.scrollTo(0, 0);
  }, [activeSuite]);

  const operation = useMutation({
    mutationFn: ({ action }: { label: string; action(): Promise<void> }) => action(),
    onMutate: () => setNotice(""),
    onError: error => setNotice(error.message),
    gcTime: 0,
  });
  const busy = operation.isPending ? operation.variables.label :
    productCardId && binding.isPending ? "正在读取商品卡…" : "";

  function reset() {
    workspace.clearDraft();
    setTab("library");
    setNotice("");
    resetPanel(n => n + 1);
    void navigate({ to: root });
  }

  return <VideoDraftContext.Provider value={workspace}>
    <AppShell activeNav="create" crumbs={[{ label: "创建", to: "/create/suite" }, { label: "爆款视频" }]}
      fullHeight statusText={busy || "工作台就绪"} statusTone={busy ? "running" : "pass"}>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto text-sm max-lg:auto-rows-max lg:grid-cols-[68px_390px_minmax(0,1fr)] lg:overflow-hidden">
        <CreateToolsNav activeTool="viral-video" />
        <ViralVideoConfigPanel
          key={generation}
          draft={draft}
          patch={patch}
          busy={busy}
          notice={notice}
          healthRetry={health.error ? () => void health.refetch() : undefined}
          storageEnabled={health.data?.publicMediaStorageEnabled}
          perform={(label, action) => { if (!busy) operation.mutate({ label, action }); }}
          openLibrary={() => {
            setTab("library");
            results.current?.scrollTo(0, 0);
            if (window.matchMedia("(max-width: 1023px)").matches)
              results.current?.scrollIntoView({ block: "start" });
          }}
          submit={async input => {
            if (!results.current) return;
            const next = await sendGeneration("viral-video", {
              ...draft, resolution: input.resolution, durationSeconds: input.durationSeconds,
              platformRatio: input.platformRatio,
            }, key => viralVideoApi.start(input, key));
            void client.invalidateQueries({ queryKey: queryKeys.history(scope, "viral_video") });
            if (!results.current) {
              workspace.rememberSubmittedBatch(draft, next.suiteId);
              return;
            }
            if (workspace.readDraft().suiteId !== draft.suiteId) return;
            patch({ suiteId: next.suiteId });
            void route(next.suiteId);
          }}
        />
        <main ref={results} className="min-w-0 p-4 lg:overflow-y-auto lg:p-5">
          <ViralVideoResultPanel
            key={activeSuite ?? generation}
            suiteId={activeSuite}
            tab={tab}
            setTab={setTab}
            disabled={!!busy}
            reset={reset}
            onDeleted={() => {
              setTab("library");
              setNotice("");
              void navigate({ to: root, replace: true });
            }}
            select={id => void route(id)}
            library={guest ? <div className="mx-auto grid max-w-md justify-items-center gap-3 py-6">
              <GuestPreviewEmptyState name="开头钩子库" description="管理并复用自己的视频开场素材。" />
              <Button variant="outline" onClick={allowAction}>管理/新增钩子</Button>
            </div> : <HookLibraryPanel language={draft.language} value={draft.hook} onChange={hook => patch({ hook })} />}
          />
        </main>
      </div>
    </AppShell>
  </VideoDraftContext.Provider>;
}
