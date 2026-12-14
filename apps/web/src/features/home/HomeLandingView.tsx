import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Trash2 } from "lucide-react";
import { productOnboardingApi, type ApiProductOnboardingSessionSummary } from "../../api/client";
import { AppShell } from "../../components/AppShell";
import { ConfirmAction } from "../../components/ConfirmAction";
import { useGuestPreview, GuestPreviewEmptyState } from "../../components/GuestPreviewEmptyState";
import { ProductCardThumb } from "../../components/product-card-picker/ProductCardFactsView";
import { Badge } from "../../components/shadcn/badge";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/shadcn/tabs";
import { InfoTip } from "../../components/ui/InfoTip";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import { Icon, ModelSettingsMessage } from "../../pages/shared";
import { ProductLinks } from "../products/ProductLinks";
import { useProductList } from "../products/product-queries";
import { OnboardingComposer } from "./OnboardingComposer";
import { formatShortDateTime } from "./onboarding-attachments";
import { useHomeDraft } from "./useHomeDraft";

const QUICK_ENTRIES = [
  { key: "suite", title: "商品套图", to: "/create/suite", icon: "grid" },
  { key: "replica", title: "爆品图复刻", to: "/create/replica", icon: "compare" },
  { key: "aplus", title: "生成 A+", to: "/create/aplus", icon: "layers" },
  { key: "canvas", title: "生图画布", to: "/create/canvas", icon: "columns" },
  { key: "viral-video", title: "爆款视频", to: "/create/viral-video", icon: "video" },
  { key: "products", title: "商品库", to: "/products", icon: "box" },
] as const;

const filters = { status: "draft", limit: 20 } as const;

export function HomeLandingView() {
  const navigate = useNavigate();
  const { guest, allowAction } = useGuestPreview();
  const scope = useDraftScope();
  const client = useQueryClient();
  const draft = useHomeDraft();
  const [active, setActive] = useState("recent");
  const [target, setTarget] = useState<ApiProductOnboardingSessionSummary | null>(null);
  const recent = useProductList({ status: "published", limit: 8 });
  const sessions = useQuery({
    queryKey: queryKeys.onboardingList(scope, filters),
    queryFn: () => productOnboardingApi.list(filters),
    enabled: !guest,
  });
  const lists = queryKeys.onboardingLists(scope);
  const create = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      await draft.flush();
      if (!allowAction()) return;
      return productOnboardingApi.createSession(draft.payload());
    },
    onSuccess: async session => {
      if (!session) return;
      client.setQueryData(queryKeys.onboarding(scope, session.id), session);
      await draft.clear();
      void client.invalidateQueries({ queryKey: lists });
    },
  });
  function start() {
    if (!create.isPending && !draft.restoring) create.mutate(undefined, {
      onSuccess: session => { if (session) void navigate({ to: "/", search: { session: session.id } }); },
    });
  }
  const cards = recent.data?.items ?? [];
  const drafts = sessions.data?.items ?? [];
  const loading = recent.isLoading || sessions.isLoading;
  const error = create.error?.message || draft.error;
  const listError = recent.error || sessions.error;

  return <AppShell activeNav="home" crumbs={[{ label: "首页" }]}
    statusText={create.isPending ? "提取中…" : loading ? "正在同步…" : "实时已同步"}
    statusTone={create.isPending || loading ? "running" : error || listError ? "error" : "pass"}>
    <main className="mx-auto grid w-full max-w-[1160px] grid-cols-1 gap-12 px-8 pt-[8vh] pb-12">
      <section aria-label="新品信息建档" className="mx-auto grid w-full max-w-[920px] grid-cols-1 gap-5">
        <header className="flex items-center justify-center gap-2">
          <h1 className="text-3xl font-semibold">新品信息建档</h1>
          <InfoTip title="建档说明" label="建档说明"
            content="输入新品参数与卖点，可附带最多 6 张供应商参考图与 3 个 .txt 文件（每个最多 200 KB）。系统会提取 6 项必填商品事实并追问缺项，仅用于商品建档入库，不直接生图。" />
        </header>
        <OnboardingComposer {...draft.composer} variant="hero" guestPreview={guest} sending={create.isPending || draft.restoring}
          onSubmit={start} ariaLabel="新品商品信息输入" submitLabel="开始建档"
          placeholder="输入商品名称、核心卖点或规格参数，也可以粘贴图片或拖入资料…" />
        {error && <div role="alert" className="flex items-center gap-2 text-destructive">
          <ModelSettingsMessage message={error} />
          <Button variant="outline" disabled={create.isPending} onClick={start}>重试</Button>
        </div>}
        <nav aria-label="快捷入口" className="grid grid-cols-3 gap-3 lg:grid-cols-6">
          {QUICK_ENTRIES.map(entry => <Button asChild key={entry.key} variant="outline" className="h-14 rounded-xl hover:border-input">
            <Link to={entry.to} data-quick-entry={entry.key}><Icon name={entry.icon} />{entry.title}</Link>
          </Button>)}
        </nav>
      </section>
      <section aria-label="商品卡与建档草稿">
        {listError && <p role="alert" className="mb-3 text-destructive">{listError.message}
          <Button variant="outline" onClick={() => { void recent.refetch(); void sessions.refetch(); }}>重试</Button></p>}
        <Tabs value={drafts.length ? active : "recent"} onValueChange={setActive} className="gap-5">
          <header className="flex items-center justify-between">
            <TabsList aria-label="首页资产切换">
              <TabsTrigger value="recent" data-home-tab="recent">{cards.length ? `最近商品卡 (${cards.length})` : "最近商品卡"}</TabsTrigger>
              {!!drafts.length && <TabsTrigger value="drafts" data-home-tab="drafts">未完成建档草稿 ({drafts.length})</TabsTrigger>}
            </TabsList>
            <Button asChild variant="ghost"><Link to="/products">查看全部<ArrowRight /></Link></Button>
          </header>
          <TabsContent value="recent">
            {guest ? <GuestPreviewEmptyState name="最近商品与草稿会话" description="继续之前的新品建档，或打开已保存的商品卡。" /> :
              recent.isPending ? <p role="status">正在加载最近商品卡…</p> :
              !cards.length ? <p className="py-10 text-center text-muted-foreground">暂无已入库商品卡，在上方输入新品资料或上传参考图即可开始建档。</p> :
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-3">
                {cards.map(card => <Card key={card.id} role="article" data-recent-card-id={card.id} className="min-w-0 grid-cols-1 p-4">
                  <Link to="/products" search={{ selected: card.id }} className="flex w-full min-w-0 items-center gap-3">
                    <ProductCardThumb src={card.coverThumbnailUrl} alt={card.name} />
                    <div className="grid min-w-0 flex-1 grid-cols-1 gap-1">
                      <strong className="truncate text-base" title={card.name}>{card.name}</strong>
                      {card.sellingPoints.slice(0, 2).map((point, index) =>
                        <span className="truncate text-muted-foreground" key={index} title={point}>{point}</span>)}
                      <small className="text-muted-foreground">{formatShortDateTime(card.updatedAt)}</small>
                    </div>
                  </Link>
                  <ProductLinks productCardId={card.id} />
                </Card>)}
              </div>}
          </TabsContent>
          <TabsContent value="drafts" className="grid grid-cols-2 gap-4 xl:grid-cols-3">
            {drafts.map(item => <Card role="article" key={item.id} data-draft-session-id={item.id} className="min-w-0 grid-cols-1 p-4">
              <Link to="/" search={{ session: item.id }} className="flex w-full min-w-0 items-center gap-3">
                <ProductCardThumb src={item.coverThumbnailUrl} alt={item.title} />
                <div className="grid min-w-0 flex-1 grid-cols-1 justify-items-start gap-2">
                  <strong className="w-full max-w-full truncate text-base" title={item.title}>{item.title}</strong>
                  <Badge variant={item.missingRequiredFields.length ? "warning" : "success"}>
                    {item.missingRequiredFields.length ? `待补 ${item.missingRequiredFields.length} 项必填` : "6 项必填已齐 · 待保存"}
                    {!!item.supplierImageCount && ` · ${item.supplierImageCount} 张参考图`}
                  </Badge>
                </div>
              </Link>
              <footer className="flex items-center gap-2">
                <small className="mr-auto text-muted-foreground">更新于 {formatShortDateTime(item.updatedAt)}</small>
                <Button size="sm" onClick={() => void navigate({ to: "/", search: { session: item.id } })}>继续建档</Button>
                <Button variant="ghost" size="icon" aria-label={"删除草稿 " + item.title} onClick={() => setTarget(item)}><Trash2 /></Button>
              </footer>
            </Card>)}
          </TabsContent>
        </Tabs>
      </section>
      {target && <DeleteDraft key={target.id} session={target} close={() => setTarget(null)} />}
    </main>
  </AppShell>;
}

function DeleteDraft({ session, close }: { session: ApiProductOnboardingSessionSummary; close(): void }) {
  const scope = useDraftScope();
  const client = useQueryClient();
  const reply = useHomeDraft(session.id);
  const remove = useMutation({
    mutationFn: () => productOnboardingApi.deleteSession(session.id),
    onSuccess: async ({ id }) => {
      client.removeQueries({ queryKey: queryKeys.onboarding(scope, id) });
      await reply.clear();
      await client.invalidateQueries({ queryKey: queryKeys.onboardingLists(scope) });
      close();
    },
  });
  return <ConfirmAction title="删除未完成建档草稿" confirmLabel="确认删除" busy={remove.isPending}
    description={`确认删除「${session.title}」及其对话记录、草稿供应商图与本机未发送的回复？此操作不可撤销。`}
    onCancel={close} onConfirm={() => remove.mutate()}>
    {remove.error && <p role="alert">{remove.error.message}</p>}
  </ConfirmAction>;
}
