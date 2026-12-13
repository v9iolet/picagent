import { useState } from "react";
import type { HookView } from "@picagent/shared/viral-video-hooks";
import { Button } from "../../../components/shadcn/button";
import { Dialog, DialogContent, DialogTitle } from "../../../components/shadcn/dialog";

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
      <DialogContent aria-describedby={undefined} aria-labelledby={undefined} aria-label="开头钩子预览" className="[&_video]:mx-auto [&_video]:max-h-[62vh] [&_video]:max-w-full [&_img]:max-w-full">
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
      <p>{hook.intro}</p>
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
