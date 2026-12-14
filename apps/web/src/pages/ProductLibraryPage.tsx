import { useState } from "react";
import { usePageTitle } from "../hooks/usePageTitle";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Trash2, X } from "lucide-react";
import { emptyProductCardFields, type ProductCardFields } from "@picagent/shared/product-card";
import { productCardsApi, type ApiProductCard } from "../api/client";
import { AppShell } from "../components/AppShell";
import { ConfirmAction } from "../components/ConfirmAction";
import { GuestPreviewEmptyState, useGuestPreview } from "../components/GuestPreviewEmptyState";
import { ProductCardThumb } from "../components/product-card-picker/ProductCardFactsView";
import { Badge } from "../components/shadcn/badge";
import { Button } from "../components/shadcn/button";
import { Card } from "../components/shadcn/card";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "../components/shadcn/dialog";
import { Tabs, TabsList, TabsTrigger } from "../components/shadcn/tabs";
import { InfoTip } from "../components/ui/InfoTip";
import { useToast } from "../components/ui/ToastProvider";
import { useDraftScope } from "../context/DraftBoundary";
import { formatShortDateTime } from "../features/home/onboarding-attachments";
import { ProductCardEditorForm } from "../features/products/ProductCardEditorForm";
import { ProductLinks } from "../features/products/ProductLinks";
import { useProductSearch } from "../features/products/ProductSearch";
import { refreshProducts, useProduct, useProductList } from "../features/products/product-queries";
import {
  productCardFieldsFromCard, supplierImagesFromCard, toCreateSupplierImagePayloads, toUpdateSupplierImagePayloads,
} from "../features/products/supplier-images";
import { queryKeys } from "../lib/query";
import { cn } from "../lib/utils";

function Editor({ card, close, created, disabled }: {
  card?: ApiProductCard; close?(): void; created?(id: string): void; disabled?: boolean;
}) {
  const [images, setImages] = useState(() => card ? supplierImagesFromCard(card) : []);
  const scope = useDraftScope();
  const client = useQueryClient();
  const { showToast } = useToast();
  const save = useMutation({
    mutationKey: queryKeys.product(scope, card?.id),
    gcTime: 0,
    mutationFn: (fields: ProductCardFields) => card
      ? productCardsApi.update(card.id, { ...fields, supplierImages: toUpdateSupplierImagePayloads(images) })
      : productCardsApi.create({ ...fields, supplierImages: toCreateSupplierImagePayloads(images) }),
    onSuccess: result => refreshProducts(client, scope, result),
  });

  const form = <ProductCardEditorForm fields={card ? productCardFieldsFromCard(card) : emptyProductCardFields()}
    supplierImages={images} onSupplierImagesChange={setImages} disabled={disabled} submitting={save.isPending}
    idPrefix={card ? "edit-" + card.id : "create-product-card"} error={save.error}
    onSubmit={fields => save.mutate(fields, { onSuccess: result => {
      showToast(card ? `商品信息卡已保存（v${result.revision}）` : `商品信息卡「${result.name}」已创建`);
      created?.(result.id);
    } })}
    submitLabel={card ? "保存修改" : "保存到商品库"}
    topSlot={card && <div className="grid justify-items-start gap-2">
      {card.status === "published" ? <ProductLinks productCardId={card.id} /> : <Badge variant="secondary">已归档</Badge>}
      <span className="text-xs text-muted-foreground">更新于 {formatShortDateTime(card.updatedAt)}</span>
    </div>}
    footerExtra={close && <Button type="button" variant="outline" disabled={save.isPending} onClick={close}>取消</Button>} />;

  return card ? form : <Dialog open onOpenChange={open => { if (!open && !save.isPending) close?.(); }}>
    <DialogContent aria-describedby={undefined} className="h-[min(820px,90dvh)] w-[min(680px,94vw)] grid-cols-1 grid-rows-[auto_1fr] overflow-hidden">
      <header className="flex items-center justify-between">
        <DialogTitle className="text-lg">新建商品信息卡</DialogTitle>
        <DialogClose asChild><Button type="button" variant="ghost" size="icon" disabled={save.isPending} aria-label="关闭新建弹窗"><X /></Button></DialogClose>
      </header>
      {form}
    </DialogContent>
  </Dialog>;
}

function Catalog({ selected }: { selected?: string }) {
  const scope = useDraftScope();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [deleting, setDeleting] = useState<ApiProductCard | null>(null);
  const [creating, setCreating] = useState(false);
  function select(id?: string) {
    if (selected !== id) void navigate({ to: "/products", search: { selected: id }, replace: !id });
  }
  const search = useProductSearch(24, () => select());
  const { list, status } = search;
  const published = useProductList({ status: "published", limit: 1 });
  const archived = useProductList({ status: "archived", limit: 1 });
  const counts = { published: published.data?.total ?? 0, archived: archived.data?.total ?? 0 };
  const filters = [["published", "在用", counts.published], ["archived", "已归档", counts.archived],
    ["all", "全部", counts.published + counts.archived]] as const;
  const id = selected || list.data?.items[0]?.id;
  // Keep the selected detail paused while its cache entry and URL are removed.
  const detail = useProduct(id, !deleting);
  const card = detail.data;
  const saving = useIsMutating({ mutationKey: queryKeys.product(scope, id) }) > 0;
  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: "archive" | "restore" | "delete" }) => productCardsApi[op](id),
    onSuccess: result => refreshProducts(client, scope, result),
  });
  function change(target: ApiProductCard, op: "archive" | "restore" | "delete") {
    action.mutate({ id: target.id, op }, {
      async onSuccess() {
        if (target.id === selected && (status !== "all" || op === "delete")) {
          await navigate({ to: "/products", search: {}, replace: true });
        }
        setDeleting(null);
        showToast({ archive: "商品信息卡已归档", restore: "商品信息卡已恢复在用", delete: "商品信息卡已删除" }[op]);
      },
    });
  }
  return <AppShell activeNav="products" fullHeight crumbs={[{ label: "商品库" }]}
    statusText={list.isFetching ? "正在同步商品库…" : `共 ${counts.published + counts.archived} 款`}
    statusTone={list.isFetching ? "running" : list.error || detail.error ? "error" : "pass"}>
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(420px,34%)] gap-4 p-5">
      <section className="flex min-h-0 min-w-0 flex-col gap-4" aria-label="商品信息卡列表">
        <header className="flex items-center gap-2">
          <h1 className="mr-auto! text-xl">商品信息卡</h1>
          <Button variant="outline" onClick={() => void navigate({ to: "/" })}>AI 建档</Button>
          <Button onClick={() => setCreating(true)}><Plus />新建商品卡</Button>
        </header>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={status} onValueChange={value => {
            const filter = filters.find(([key]) => key === value);
            if (filter) search.filter(filter[0]);
          }}>
            <TabsList aria-label="商品卡状态筛选">
              {filters.map(([key, label, count]) => <TabsTrigger key={key} value={key} data-status-filter={key}>
                {label} {count}
              </TabsTrigger>)}
            </TabsList>
          </Tabs>
          <InfoTip label="状态与快照说明" title="状态与历史快照" align="start"
            content="已归档的商品卡不再出现在创作页选择器中。修改、归档或删除商品卡均不影响历史套图与复刻批次已冻结的商品快照。" />
          <div className="ml-auto w-80">{search.searchBar}</div>
        </div>
        <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(min(100%,330px),1fr))] gap-3 overflow-auto p-1">
          {list.error ? <p role="alert">{list.error.message}</p> : list.isPending ? <p role="status">正在加载商品信息卡…</p> :
            !list.data.items.length ? <p className="col-span-full py-20 text-center text-muted-foreground">
              {search.keyword ? "未找到匹配的商品卡，请尝试其他关键词。" : status === "archived" ? "暂无已归档商品卡" : "暂无商品信息卡，可通过 AI 建档或手动新建。"}
            </p> : list.data.items.map(item =>
              <Card role="article" key={item.id} data-product-card-id={item.id}
                className={cn("min-w-0 grid-cols-1 gap-3 p-4", item.id === id && "border-primary ring-1 ring-primary")}>
                <Button type="button" variant="ghost" aria-pressed={item.id === id} className="h-auto w-full min-w-0 max-w-full justify-start gap-3 overflow-hidden p-0 text-left"
                  onClick={() => select(item.id)}>
                  <ProductCardThumb src={item.coverThumbnailUrl} alt={item.name} className="size-20" />
                  <span className="grid min-w-0 flex-1 grid-cols-1 gap-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant={item.status === "published" ? "success" : "secondary"}>{item.status === "published" ? "在用" : "已归档"}</Badge>
                      v{item.revision} · {formatShortDateTime(item.updatedAt)}
                    </span>
                    <strong className="truncate text-base" title={item.name}>{item.name}</strong>
                    {item.sellingPoints.slice(0, 2).map((point, index) => <span key={index} className="truncate text-xs text-muted-foreground" title={point}>{point}</span>)}
                  </span>
                </Button>
                {item.status === "published" && <ProductLinks productCardId={item.id} />}
              </Card>)}
        </div>
        {search.pagination}
      </section>
      <aside aria-label="商品卡详情" className="flex min-h-0 min-w-0 flex-col gap-3 rounded-xl border border-solid border-border bg-card p-4">
        <header className="flex items-center gap-2">
          <h2 className="mr-auto! truncate text-base" title={card?.name}>{card?.name ?? "商品卡详情"}</h2>
          {card && <>
            <Badge data-testid="product-revision-badge" variant="secondary">v{card.revision}</Badge>
            <Button variant="outline" size="sm" className="shrink-0" disabled={saving || action.isPending}
              onClick={() => change(card, card.status === "published" ? "archive" : "restore")}>
              {card.status === "published" ? "归档" : "恢复在用"}
            </Button>
            <Button variant="ghost" size="icon" className="shrink-0" aria-label="删除" disabled={saving || action.isPending}
              onClick={() => { action.reset(); setDeleting(card); }}><Trash2 className="text-destructive" /></Button>
          </>}
        </header>
        {action.error && !deleting && <p role="alert">{action.error.message}</p>}
        {!id ? <p className="text-muted-foreground">选择一张商品信息卡，查看或编辑商品事实。</p> :
          detail.error ? <p role="alert">{detail.error.message}</p> :
          card ? <Editor key={card.id + ":" + card.revision} card={card} disabled={action.isPending} /> : <p role="status">正在加载商品卡详情…</p>}
      </aside>
    </main>
    {creating && <Editor close={() => setCreating(false)} created={id => { search.reset(); select(id); setCreating(false); }} />}
    {deleting && <ConfirmAction title={`确认删除「${deleting.name}」？`} confirmLabel="确认删除" busy={action.isPending}
      description="删除后将永久移除商品信息卡及其供应商参考图。已生成批次的历史快照不受影响。"
      onConfirm={() => change(deleting, "delete")} onCancel={() => setDeleting(null)}>
      {action.error && <p role="alert">{action.error.message}</p>}
    </ConfirmAction>}
  </AppShell>;
}

export function ProductLibraryPage({ initialSelectedId }: { initialSelectedId?: string }) {
  const { guest, allowAction } = useGuestPreview();
  const navigate = useNavigate();
  usePageTitle("商品库");
  return guest ? <AppShell activeNav="products" crumbs={[{ label: "商品库" }]}>
      <main className="p-6">
        <header className="flex items-center gap-2">
          <h1 className="mr-auto! text-xl">商品信息卡</h1>
          <Button variant="outline" onClick={() => void navigate({ to: "/" })}>AI 建档</Button>
          <Button onClick={allowAction}><Plus />新建商品卡</Button>
        </header>
        <GuestPreviewEmptyState variant="page" name="商品库" description="管理商品信息卡，或选择在用商品开始创作。" />
      </main>
    </AppShell> : <Catalog selected={initialSelectedId} />;
}
