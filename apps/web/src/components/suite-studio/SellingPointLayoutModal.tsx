import { useState } from "react";
import { ArrowDown, ArrowUp, Maximize2, X } from "lucide-react";
import {
  SELLING_POINT_LAYOUT_GROUPS, SELLING_POINT_LAYOUTS, resolveSellingPointLayouts, type SellingPointLayout,
} from "@picagent/shared/selling-point-layouts";
import { Button } from "../shadcn/button";
import { SellingPointLayoutPreview, SellingPointLayoutZoom } from "./SellingPointLayoutPreview";
import { StudioDialog } from "./StudioDialog";

type Props = {
  selectedIds: string[];
  maxCount: number;
  smartCapacity?: number;
  single?: boolean;
  busy?: boolean;
  error?: string;
  close: () => void;
  apply: (ids: string[]) => void;
};

const groups = Object.entries({ all: "全部", ...SELLING_POINT_LAYOUT_GROUPS }).map(([key, label]) => ({
  key, label, layouts: SELLING_POINT_LAYOUTS.filter(layout => key === "all" || layout.group === key),
}));

export function SellingPointLayoutModal({ selectedIds, maxCount, smartCapacity, single, busy, error, close, apply }: Props) {
  const [selected, setSelected] = useState(() => resolveSellingPointLayouts(selectedIds, SELLING_POINT_LAYOUTS.length));
  const [group, setGroup] = useState(groups[0]);
  const [zoom, setZoom] = useState<SellingPointLayout>();
  const limit = smartCapacity ?? maxCount;
  const appliedCount = Math.min(selected.length, limit);
  const remaining = Math.max(0, maxCount - appliedCount);

  function remove(id: string) {
    setSelected((layouts) => layouts.filter((layout) => layout.id !== id));
  }

  function move(index: number, delta: number) {
    const next = [...selected];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    setSelected(next);
  }

  return (
    <StudioDialog dismissDisabled={busy} title={single ? "换版式" : "选择卖点图版式"} close={close} wide className="h-[min(800px,94dvh)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden!">
      <div className="grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)_auto_auto] gap-3 md:grid-cols-[minmax(0,1fr)_320px] md:grid-rows-[minmax(0,1fr)_auto]">
        <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-2 md:row-span-2">
          <div role="group" aria-label="版式分类" className="flex flex-wrap gap-1">
            {groups.map(item => (
              <Button key={item.key} type="button" variant={group === item ? "default" : "ghost"}
                size="sm" aria-pressed={group === item} onClick={() => setGroup(item)}>
                {item.label} <span className="opacity-75">{item.layouts.length}</span>
              </Button>
            ))}
          </div>
          <div className="grid min-h-0 grid-cols-1 content-start gap-3 overflow-y-auto p-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="内置版式" role="group">
            {group.layouts.map(layout => {
              const order = selected.findIndex(({ id }) => id === layout.id) + 1;
              return (
                <div key={layout.id} className="relative grid min-w-0">
                  <button
                    type="button" aria-label={layout.name} aria-describedby={`layout-summary-${layout.id}`}
                    className="grid cursor-pointer content-start gap-1 rounded-xl border border-border bg-card p-2 text-left hover:border-input disabled:cursor-default disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-muted aria-pressed:ring-1 aria-pressed:ring-primary"
                    aria-pressed={order > 0} disabled={busy || (!single && !order && selected.length >= limit)}
                    onClick={() => single ? setSelected([layout]) : order ? remove(layout.id) : setSelected([...selected, layout])}
                  >
                    <SellingPointLayoutPreview layout={layout} />
                    <strong className="mt-1 flex items-center gap-1">
                      {order > 0 && <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-xs text-primary-foreground" aria-hidden="true">{order}</span>}
                      {layout.name}
                    </strong>
                    <small className="text-xs text-muted-foreground" id={`layout-summary-${layout.id}`}>{layout.summary}</small>
                  </button>
                  <Button type="button" variant="outline" size="icon" className="absolute top-1.5 right-2 size-7"
                    aria-label={`放大预览 ${layout.name}`} onClick={() => setZoom(layout)}><Maximize2 /></Button>
                </div>
              );
            })}
          </div>
        </div>
        <section className="max-h-[23vh] overflow-y-auto rounded-lg bg-muted p-3 text-sm md:max-h-full" aria-label="版式选择摘要">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold">已选版式</h3>
            <output aria-label="已选版式数量">{selected.length} / {limit}</output>
          </div>
          {selected.length > limit && (
            <p role="alert" className="mb-2 rounded bg-amber-50 p-2 text-amber-900">当前卖点图仅有 {limit} 张，应用时只保留前 {limit} 个版式。可先调整顺序。</p>
          )}
          {smartCapacity !== undefined && (
            <p className="mb-2">指定版式后将切换为自定义配置，生成 {Math.max(maxCount, appliedCount)} 张卖点图。</p>
          )}
          {single ? <p>按商品原图和当前卖点重新生成这一张，将调用生图模型。</p> : <>
          <p className="text-xs text-muted-foreground">每种版式生成 1 张，剩余卖点图 AI 补齐。</p>
          <p className="mt-1 text-xs text-muted-foreground">优先匹配功能或细节，同类按选择顺序分配。</p></>}
          {selected.length ? (
            <>
              <ol aria-label="已选版式" className="my-3 grid gap-2">
                {selected.map((layout, index) => (
                  <li key={layout.id} className="flex items-center gap-2 rounded-lg bg-card p-2">
                    <SellingPointLayoutPreview layout={layout} thumbnail />
                    <div className="min-w-0 flex-1">
                      <strong className="block text-xs">{layout.name}</strong>
                      <small className="text-muted-foreground">{SELLING_POINT_LAYOUT_GROUPS[layout.group]}</small>
                    </div>
                    {!single && <div className="flex">
                      <Button type="button" variant="ghost" size="icon" className="size-7" disabled={!index}
                        aria-label={`上移 ${layout.name}`} onClick={() => move(index, -1)}><ArrowUp /></Button>
                      <Button type="button" variant="ghost" size="icon" className="size-7" disabled={index === selected.length - 1}
                        aria-label={`下移 ${layout.name}`} onClick={() => move(index, 1)}><ArrowDown /></Button>
                      <Button type="button" variant="ghost" size="icon" className="size-7"
                        aria-label={`移除 ${layout.name}`} onClick={() => remove(layout.id)}><X /></Button>
                    </div>}
                  </li>
                ))}
              </ol>
              {!single && <Button type="button" variant="outline" size="sm" onClick={() => setSelected([])}>清空</Button>}
            </>
          ) : (
            <div className="grid gap-1 py-3 text-center text-muted-foreground">
              <strong>暂未选择版式</strong>
              {!single && <small>卖点图将使用 AI 智能版式</small>}
            </div>
          )}
          {!single && <p className="mt-3 rounded-lg border border-dashed border-input p-2 text-center" aria-live="polite">AI 补齐 {remaining} 张</p>}
        </section>
        <footer className="grid">
          {error && <p className="mb-2 text-destructive" role="alert">{error}</p>}
          <Button type="button" size="lg" disabled={busy || (single && (!selected.length || selected[0].id === selectedIds[0]))} onClick={() => apply(selected.slice(0, limit).map(({ id }) => id))}>
            {single ? "确认换版式并生成" : `应用 ${appliedCount} 个版式`}
          </Button>
        </footer>
      </div>
      {zoom && <SellingPointLayoutZoom layout={zoom} close={() => setZoom(undefined)} />}
    </StudioDialog>
  );
}
