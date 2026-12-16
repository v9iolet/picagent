import { useState } from "react";
import type { HookView } from "@picagent/shared/viral-video-hooks";
import { Button } from "../../../components/shadcn/button";
import { Dialog, DialogContent, DialogTitle } from "../../../components/shadcn/dialog";
import { hookLanguages, speechModes } from "./hook-metadata";

export function HookPreviewModal({
  hooks,
  initialId,
  onSelect,
  onClose,
}: {
  hooks: HookView[];
  initialId: string;
  onSelect: (hook: HookView) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(
    Math.max(
      0,
      hooks.findIndex((h) => h.id === initialId),
    ),
  );
  const hook = hooks[index];
  if (!hook) return null;
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined} aria-labelledby={undefined} aria-label="开头钩子预览" className="grid-cols-1 gap-3 wrap-anywhere [&_video]:mx-auto [&_video]:max-h-[50dvh] [&_video]:max-w-full [&_img]:max-w-full">
      <header className="flex items-center justify-between gap-2">
        <DialogTitle className="m-0 text-lg">{hook.name}</DialogTitle>
        <Button variant="outline" onClick={onClose}>关闭</Button>
      </header>
      {hook.videoPreviewUrl ? (
        <video
          key={hook.id}
          controls
          autoPlay
          playsInline
          poster={hook.coverPreviewUrl ?? undefined}
          src={hook.videoPreviewUrl}
        />
      ) : (
        hook.coverPreviewUrl && <img src={hook.coverPreviewUrl} alt={hook.name} />
      )}
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm [&_dd]:m-0 [&_dt]:text-muted-foreground">
        <dt>镜头手法</dt><dd>{hook.intro}</dd>
        <dt>适用品类</dt><dd>{hook.productCategories?.join("、") || "未标注"}</dd>
        <dt>手法标签</dt><dd>{hook.techniques?.join("、") || "未标注"}</dd>
        <dt>揭晓时刻</dt><dd>{hook.revealAtMs == null ? "未标注" : `${hook.revealAtMs / 1000} 秒`}</dd>
        <dt>口播模式</dt><dd>{speechModes[hook.speechMode] ?? "未标注"}
          {!!hook.languages?.length && " · " + hook.languages.map(code => hookLanguages[code] ?? code).join("、")}
        </dd>
      </dl>
      <footer className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}>
          上一条
        </Button>
        <Button variant="outline" disabled={index + 1 >= hooks.length} onClick={() => setIndex(index + 1)}>
          下一条
        </Button>
        <Button
          onClick={() => {
            onSelect(hook);
            onClose();
          }}
        >
          使用此开头
        </Button>
      </footer>
    </DialogContent>
    </Dialog>
  );
}
