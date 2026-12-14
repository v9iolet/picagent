import { useState } from "react";
import { ChevronRight, Package, X } from "lucide-react";
import type { ApiProductCard } from "../../api/client";
import { useProduct } from "../../features/products/product-queries";
import { useProductSearch } from "../../features/products/ProductSearch";
import { useGuestPreview, GuestPreviewEmptyState } from "../GuestPreviewEmptyState";
import { Button } from "../shadcn/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "../shadcn/dialog";
import { ScrollArea } from "../shadcn/scroll-area";
import { InfoTip } from "../ui/InfoTip";
import { ProductCardFactsView, ProductCardThumb } from "./ProductCardFactsView";

export function ProductCardTrigger({ disabled, onClick }: { disabled?: boolean; onClick(): void }) {
  return <Button type="button" variant="outline" aria-haspopup="dialog" disabled={disabled} onClick={onClick}
    className="mb-2.5 h-10 w-full justify-start rounded-lg border-dashed border-input bg-background hover:border-primary">
    <Package />选择商品信息卡（选填）<ChevronRight className="ml-auto" />
  </Button>;
}

export interface ProductCardPickerModalProps {
  open: boolean;
  selectedCardId?: string | null;
  onClose: () => void;
  onConfirm: (card: ApiProductCard) => void;
  title?: string;
}

export function ProductCardPickerModal(props: ProductCardPickerModalProps) {
  const { guest } = useGuestPreview();
  if (!props.open) return null;
  return <Dialog open onOpenChange={open => { if (!open) props.onClose(); }}>
    <DialogContent data-product-card-picker-modal aria-describedby={undefined}
      className={guest ? "grid-cols-1" : "h-[min(720px,90dvh)] w-[min(960px,95vw)] grid-cols-1 grid-rows-[auto_auto_1fr_auto] overflow-hidden"}>
      <header className="flex items-center gap-2">
        <DialogTitle className="text-lg">{props.title ?? "选择商品信息卡"}</DialogTitle>
        <InfoTip label="商品信息卡选择说明" title="绑定规则" align="start"
          content="仅展示在用商品信息卡，单批次最多绑定 1 张。供应商参考图仅用于认款展示，不流入生图原图区。" />
        <DialogClose asChild><Button className="ml-auto" type="button" variant="ghost" size="icon"
          aria-label="关闭商品信息卡选择器"><X /></Button></DialogClose>
      </header>
      {guest ? <GuestPreviewEmptyState name="商品信息卡" description="选择已发布的商品信息卡以填入本次创作。" />
        : <PickerBody {...props} />}
    </DialogContent>
  </Dialog>;
}

function PickerBody({ selectedCardId, onClose, onConfirm }: ProductCardPickerModalProps) {
  const [selection, select] = useState(selectedCardId);
  const { list, searchBar, keyword, pagination } = useProductSearch(10);
  const items = list.data?.items.filter(item => item.status === "published") ?? [];
  const id = items.find(item => item.id === selection)?.id ?? items[0]?.id;
  const detail = useProduct(id);
  const card = detail.data?.status === "published" ? detail.data : null;
  return <>
    {searchBar}
    <div className="grid min-h-0 grid-cols-[2fr_3fr] gap-4">
      <section aria-label="在用商品信息卡列表" className="flex min-h-0 min-w-0 flex-col gap-3">
        <div className="grid flex-1 auto-rows-max grid-cols-1 gap-2 overflow-auto p-1">
          {list.error ? <p role="alert">{list.error.message}</p> : list.isPending ? <p role="status">正在加载商品信息卡…</p> :
            !items.length ? <p>{keyword ? "未找到匹配的在用商品卡" : "暂无在用商品信息卡，可先在首页建档。"}</p> :
              items.map(item => <Button type="button" variant="outline" key={item.id} data-picker-card-id={item.id}
                className="h-auto w-full min-w-0 max-w-full justify-start gap-3 overflow-hidden p-2 text-left aria-pressed:border-primary aria-pressed:bg-muted"
                aria-pressed={item.id === id} onClick={() => select(item.id)}>
                <ProductCardThumb className="size-12" src={item.coverThumbnailUrl} alt={item.name} />
                <span className="grid min-w-0 flex-1 grid-cols-1 gap-1">
                  <strong className="truncate" title={item.name}>{item.name}</strong>
                  <span className="truncate text-xs text-muted-foreground">{item.sellingPoints[0]}</span>
                </span>
              </Button>)}
        </div>
        {pagination}
      </section>
      <ScrollArea role="region" aria-label="商品信息卡事实预览" className="min-h-0 min-w-0 rounded-lg bg-background">
        <div className="p-4">
          {!id ? "选择左侧商品卡预览详情" : detail.error ? <p role="alert">{detail.error.message}</p> :
            detail.isPending ? "正在读取商品事实…" : card ? <ProductCardFactsView {...card} fields={card} /> :
              <p role="alert">该商品信息卡已归档，无法绑定到新建批次。</p>}
        </div>
      </ScrollArea>
    </div>
    <footer className="flex items-center gap-2">
      <span className="mr-auto min-w-0 truncate">{card ? "已选：" + card.name : "请选择一张在用商品信息卡"}</span>
      <Button type="button" variant="outline" className="shrink-0" onClick={onClose}>取消</Button>
      <Button type="button" className="shrink-0" disabled={!card || detail.isFetching || !!detail.error}
        onClick={() => { if (card) { onConfirm(card); onClose(); } }}>确认选择</Button>
    </footer>
  </>;
}
