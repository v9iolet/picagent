import { useState } from "react";
import { useProduct } from "../../features/products/product-queries";
import { useGuestPreview, GuestPreviewEmptyState } from "../GuestPreviewEmptyState";
import { Badge } from "../shadcn/badge";
import { Button } from "../shadcn/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "../shadcn/dialog";
import { ProductCardFactsView, ProductCardThumb } from "./ProductCardFactsView";
import { hasFullProductCardFacts, toSelectedProductCardSummary, type SelectedProductCardSummary } from "./types";

export interface SelectedProductCardBarProps {
  card: SelectedProductCardSummary;
  readOnly?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onChangeCard?: () => void;
  onRemove?: () => void;
}

export function SelectedProductCardBar({
  card,
  readOnly = false,
  disabled = false,
  compact = false,
  onChangeCard,
  onRemove,
}: SelectedProductCardBarProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const { guest } = useGuestPreview();
  const fetchId = detailOpen && !readOnly && !hasFullProductCardFacts(card) ? card.cardId : undefined;
  const detail = useProduct(fetchId);
  const data = fetchId && detail.data ? toSelectedProductCardSummary(detail.data) : card;

  return <div className="mb-2.5 flex min-w-0 flex-wrap items-center gap-2 overflow-hidden rounded-lg border border-solid border-border bg-card p-2"
    data-selected-product-card-bar data-card-id={card.cardId} data-readonly={readOnly}>
    <ProductCardThumb src={guest ? null : card.coverThumbnailUrl} alt={card.name} className={compact ? "size-9" : "size-12"} />
    <div className="grid min-w-0 flex-[1_1_8rem] grid-cols-1 gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <strong className="min-w-0 truncate" title={card.name}>{card.name}</strong>
        {readOnly && <Badge variant="secondary" className="shrink-0" data-snapshot-revision={card.revision}>快照 v{card.revision}</Badge>}
      </div>
      {card.sellingPoints?.[0] && <span className="truncate text-xs text-muted-foreground" title={card.sellingPoints[0]}>{card.sellingPoints[0]}</span>}
    </div>
    <div className="ml-auto flex gap-1">
      <Button type="button" variant="secondary" size="sm" onClick={() => setDetailOpen(true)}>查看详情</Button>
      {!readOnly && onChangeCard && <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onChangeCard}>更换</Button>}
      {!readOnly && onRemove && <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>移除</Button>}
    </div>
    <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
      <DialogContent data-product-card-detail-dialog className="grid-cols-1 grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden">
        <DialogTitle className="text-lg">{readOnly ? "商品信息卡快照详情" : "商品信息卡详情"}</DialogTitle>
        <DialogDescription className="text-muted-foreground">{readOnly
          ? "此处展示批次提交时的商品卡快照，后续编辑、归档或删除不影响历史快照。"
          : "商品事实将在生成时自动带入，供应商参考图仅用于认款展示。"}</DialogDescription>
        <div className="min-h-0 overflow-auto pr-2">
          {guest ? <GuestPreviewEmptyState name="商品信息卡" description="登录后查看完整商品事实。" /> :
            fetchId && detail.isPending ? "正在加载商品信息卡完整事实…" : detail.error ? <p role="alert">{detail.error.message}</p> :
              <ProductCardFactsView {...data} snapshotMode={readOnly} fields={data} />}
        </div>
        <DialogClose asChild><Button type="button" className="justify-self-end">关闭</Button></DialogClose>
      </DialogContent>
    </Dialog>
  </div>;
}
