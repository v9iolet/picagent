import { Modal } from "./ui/Modal";
import { buttonVariants } from "./shadcn/button";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../pages/shared";

export interface LightboxPreview {
  url: string;
  title: string;
  subtitle?: string;
  beforeUrl?: string | null;
  beforeLabel?: string;
  afterLabel?: string;
}

export function BeforeAfterLightbox({ preview, onClose }: { preview: LightboxPreview; onClose: () => void }) {
  const hasCompare = Boolean(preview.beforeUrl && preview.beforeUrl !== preview.url);
  const [viewMode, setViewMode] = useState<"compare" | "single">(hasCompare ? "compare" : "single");
  const [split, setSplit] = useState(50);
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setViewMode(hasCompare ? "compare" : "single");
    setSplit(50);
  }, [preview.url, preview.beforeUrl, hasCompare]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewMode === "compare" && event.key === "ArrowLeft") {
        event.preventDefault();
        setSplit((value) => Math.max(0, value - 4));
      } else if (viewMode === "compare" && event.key === "ArrowRight") {
        event.preventDefault();
        setSplit((value) => Math.min(100, value + 4));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, viewMode]);

  const updateSplitFromClientX = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const percent = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    setSplit(percent);
  };

  return (
    <Modal aria-labelledby="ba-preview-title" size="xl" onClose={onClose}
      className="flex h-[92dvh] flex-col overflow-hidden bg-zinc-950 text-white">
        <header className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="text-xs text-zinc-400 [&_h2]:text-lg [&_h2]:text-white">
            <p>{hasCompare ? "BEFORE / AFTER COMPARE" : "IMAGE PREVIEW"}</p>
            <h2 id="ba-preview-title">{preview.title}</h2>
            {preview.subtitle && <span>{preview.subtitle}</span>}
          </div>
          <div className="flex items-center gap-4">
            {hasCompare && (
              <div className="flex rounded-lg bg-zinc-800 p-1 [&_button]:rounded-md [&_button]:px-3 [&_button]:py-1 [&_button[aria-selected=true]]:bg-white [&_button[aria-selected=true]]:text-black" role="tablist" aria-label="预览模式">
                <button type="button" role="tab" aria-selected={viewMode === "compare"} onClick={() => setViewMode("compare")}>卷帘对比</button>
                <button type="button" role="tab" aria-selected={viewMode === "single"} onClick={() => setViewMode("single")}>单图查看</button>
              </div>
            )}
            <button type="button" className={buttonVariants({ variant: "ghost", size: "icon", className: "hover:text-black" })} aria-label="关闭图片预览" onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 bg-black">
          {hasCompare && viewMode === "compare" ? (
            <div
              ref={stageRef}
              data-testid="compare-stage" className="relative size-full cursor-ew-resize touch-none overflow-hidden select-none"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setDragging(true);
                updateSplitFromClientX(event.clientX);
              }}
              onPointerMove={(event) => {
                if (dragging) updateSplitFromClientX(event.clientX);
              }}
              onPointerUp={() => setDragging(false)}
              onPointerCancel={() => setDragging(false)}
            >
              <img className="pointer-events-none size-full object-contain" src={preview.url} alt={`${preview.title} 编辑后`} draggable={false} />
              <div className="absolute inset-0 bg-black" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
                <img className="pointer-events-none size-full object-contain" src={preview.beforeUrl!} alt={`${preview.title} 编辑前`} draggable={false} />
              </div>
              <span className="absolute top-4 left-4 rounded-md bg-black/75 px-3 py-1">{preview.beforeLabel ?? "编辑前 · 来源版本"}</span>
              <span className="absolute top-4 right-4 rounded-md bg-black/75 px-3 py-1">{preview.afterLabel ?? "编辑后 · 子卡结果"}</span>
              <div className="absolute inset-y-0 w-0.5 bg-white shadow-md" style={{ left: `${split}%` }}>
                <span
                  className="absolute top-1/2 left-1/2 grid size-10 -translate-1/2 place-items-center rounded-full bg-white text-xl text-black shadow-lg"
                  role="slider"
                  tabIndex={0}
                  aria-label="编辑前后对比滑块"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(split)}
                >
                  ⇆
                </span>
              </div>
            </div>
          ) : (
            <div className="size-full [&_img]:size-full [&_img]:object-contain">
              <img src={preview.url} alt={preview.title} />
            </div>
          )}
        </div>
        {hasCompare && viewMode === "compare" && (
          <footer className="flex justify-between p-4 text-zinc-300">
            <span>左右拖动分割线或按键盘 ← / → 键微调对比位置</span>
            <strong>{Math.round(split)}% / {100 - Math.round(split)}%</strong>
          </footer>
        )}
    </Modal>
  );
}
