import { Button } from "../shadcn/button";
import { useState } from "react";
import { SELLING_POINT_LAYOUTS, resolveSellingPointLayouts } from "@picagent/shared/selling-point-layouts";
import { SellingPointLayoutPreview } from "./SellingPointLayoutPreview";
import { StudioDialog } from "./StudioDialog";

type Props = {
  selectedIds: string[];
  maxCount: number;
  close: () => void;
  apply: (ids: string[]) => void;
};

export function SellingPointLayoutModal({ selectedIds, maxCount, close, apply }: Props) {
  const [selected, setSelected] = useState(() => resolveSellingPointLayouts(selectedIds, maxCount));

  function remove(id: string) {
    setSelected((layouts) => layouts.filter((layout) => layout.id !== id));
  }

  return (
    <StudioDialog title="选择卖点图版式" close={close} wide className="h-[min(800px,94dvh)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden!">
      <div className="grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)_auto_auto] gap-3 md:grid-cols-[minmax(0,1fr)_260px] md:grid-rows-[minmax(0,1fr)_auto]">
        <div className="grid min-h-0 grid-cols-1 content-start gap-3 overflow-y-auto p-1 sm:grid-cols-2 md:row-span-2 lg:grid-cols-3" aria-label="内置版式" role="group">
          {SELLING_POINT_LAYOUTS.map((layout) => {
            const order = selected.findIndex(({ id }) => id === layout.id) + 1;
            return (
              <button
                type="button"
                key={layout.id}
                className="grid cursor-pointer content-start gap-1 rounded-xl border border-solid border-border bg-card p-2 text-left hover:border-input disabled:cursor-default disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-muted [&_small]:text-xs [&_small]:text-muted-foreground"
                aria-label={layout.name}
                aria-describedby={`layout-summary-${layout.id}`}
                aria-pressed={order > 0}
                disabled={order === 0 && selected.length >= maxCount}
                onClick={() => order ? remove(layout.id) : setSelected([...selected, layout])}
              >
                <span className="relative mb-1 [&_svg]:w-full">
                  <SellingPointLayoutPreview id={layout.id} />
                  {order > 0 && <span className="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-primary text-white" aria-hidden="true">{order}</span>}
                </span>
                <strong>{layout.name}</strong>
                <small id={`layout-summary-${layout.id}`}>{layout.summary}</small>
              </button>
            );
          })}
        </div>
        <section className="max-h-[23vh] overflow-y-auto rounded-lg bg-muted p-3 text-sm md:max-h-full" aria-label="版式选择摘要">
          <div className="mb-2 flex items-center justify-between">
            <h3>已选版式</h3>
            <output aria-label="已选版式数量">{selected.length} / {maxCount}</output>
          </div>
          <p>每种版式生成 1 张，剩余卖点图 AI 补齐。</p>
          {selected.length > 0 ? (
            <>
              <ol aria-label="已选版式">
                {selected.map(({ id, name, tag }) => (
                  <li key={id}>
                    <div className="flex items-center justify-between py-1 [&_small]:block">
                      <div><strong>{name}</strong><small>{tag}</small></div>
                      <Button type="button" variant="ghost" size="icon" aria-label={`移除 ${name}`} onClick={() => remove(id)}>×</Button>
                    </div>
                  </li>
                ))}
              </ol>
              <Button type="button" variant="outline" onClick={() => setSelected([])}>清空</Button>
            </>
          ) : (
            <div className="grid gap-1 py-3 text-center text-muted-foreground">
              <strong>暂未选择版式</strong>
              <small>卖点图将使用 AI 智能版式</small>
            </div>
          )}
        </section>
        <footer className="grid">
          <Button type="button" onClick={() => apply(selected.map(({ id }) => id))}>
            应用 {selected.length} 个版式
          </Button>
        </footer>
      </div>
    </StudioDialog>
  );
}
