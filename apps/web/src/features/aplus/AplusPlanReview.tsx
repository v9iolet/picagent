import { Button } from "../../components/shadcn/button";
import { Textarea } from "../../components/shadcn/textarea";
import { useState } from "react";
import { APLUS_MODULES, type AplusModuleCode } from "@picagent/shared/aplus";
import { Icon } from "../../pages/shared";
import type { AplusPlanModule } from "./aplus-studio";

export function AplusPlanReview({
  globalPlan, modules, language, stale, busy, edited, blocked, onChange, onSave, onConfirm, onReplan,
}: {
  globalPlan: string | null;
  modules: AplusPlanModule[];
  language: string;
  stale: boolean;
  busy: boolean;
  edited: boolean;
  blocked: boolean;
  onChange: (modules: AplusPlanModule[]) => void;
  onSave: () => void;
  onConfirm: () => void;
  onReplan: () => void;
}) {
  const [dragged, setDragged] = useState<AplusModuleCode | null>(null);

  function move(code: AplusModuleCode, to: number) {
    const from = modules.findIndex(({ moduleCode }) => moduleCode === code);
    if (from < 0 || from === to || to < 0 || to >= modules.length) return;
    const next = [...modules];
    const [module] = next.splice(from, 1);
    next.splice(to, 0, module);
    onChange(next);
  }

  return (
    <section className="grid gap-4 [&_small]:text-muted-foreground" aria-label="方案确认">
      <div className="flex flex-wrap items-center justify-between gap-2 sticky top-0 z-10 rounded-lg bg-card p-3 shadow-sm [&_h3]:m-0">
        <div>
          <h3>方案确认</h3>
          <small>{modules.length} 个模块</small>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stale ? (
            <Button type="button" disabled={busy || blocked} onClick={onReplan}>方案已失效，重新规划</Button>
          ) : (
            <>
              {edited && <Button variant="outline" type="button" disabled={busy} onClick={onSave}>保存方案</Button>}
              <Button type="button" disabled={busy} onClick={onConfirm}>确认出图</Button>
            </>
          )}
        </div>
      </div>
      {globalPlan && (
        <details className="rounded-lg bg-muted p-4 [&_summary]:cursor-pointer [&_summary]:font-semibold [&_p]:mb-0 [&_p]:whitespace-pre-wrap [&_p]:wrap-anywhere" open>
          <summary>策划思路</summary>
          <p>{globalPlan}</p>
        </details>
      )}
      <ol className="m-0 grid list-none gap-3 p-0">
        {modules.map(({ moduleCode, copyRequirements }, index) => {
          const name = APLUS_MODULES.find(({ code }) => code === moduleCode)?.name ?? moduleCode;
          return (
            <li
              key={moduleCode}
              className="min-w-0 rounded-xl border border-solid border-border bg-card shadow-sm grid gap-3 p-4 data-[dragging=true]:opacity-50 [&_label]:grid [&_label]:gap-2 [&_label]:text-xs"
              data-dragging={dragged === moduleCode}
              onDragOver={(event) => {
                if (dragged && !busy && !stale) event.preventDefault();
              }}
              onDrop={(event) => {
                if (!dragged || busy || stale) return;
                event.preventDefault();
                move(dragged, index);
                setDragged(null);
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="flex flex-wrap items-center gap-2">
                  <span
                    role="img"
                    aria-label={`拖动排序 ${name}`}
                    className="inline-flex cursor-grab text-muted-foreground [&_svg]:size-4"
                    draggable={!busy && !stale}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", moduleCode);
                      setDragged(moduleCode);
                    }}
                    onDragEnd={() => setDragged(null)}
                  ><Icon name="move" /></span>
                  {name}
                </strong>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" type="button" aria-label={`上移 ${name}`} disabled={busy || stale || index === 0} onClick={() => move(moduleCode, index - 1)}>↑</Button>
                  <Button variant="ghost" size="icon" type="button" aria-label={`下移 ${name}`} disabled={busy || stale || index === modules.length - 1} onClick={() => move(moduleCode, index + 1)}>↓</Button>
                  <Button variant="ghost" size="icon"
                    type="button"
                    aria-label={`删除 ${name}`}
                    disabled={busy || stale || modules.length <= 1}
                    title={modules.length <= 1 ? "至少保留 1 个模块" : undefined}
                    onClick={() => onChange(modules.filter((item) => item.moduleCode !== moduleCode))}
                  ><Icon name="trash" /></Button>
                </div>
              </div>
              {language === "none" ? <small>不加文字</small> : (
                <label>
                  文案要求
                  <Textarea className="min-h-16"
                    aria-label={`${name}文案要求`}
                    rows={2}
                    value={copyRequirements}
                    disabled={busy || stale}
                    onChange={(event) => onChange(modules.map((item) => item.moduleCode === moduleCode
                      ? { ...item, copyRequirements: event.target.value }
                      : item))}
                  />
                </label>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
