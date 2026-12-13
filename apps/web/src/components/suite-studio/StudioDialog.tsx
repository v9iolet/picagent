import { Button } from "../shadcn/button";
import { DialogTitle } from "../shadcn/dialog";
import { cn } from "../../lib/utils";
import type { ReactNode } from "react";
import { Modal } from "../ui/Modal";

export function StudioDialog({
  title,
  close,
  children,
  dismissDisabled,
  wide = false,
  className = "",
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  dismissDisabled?: boolean;
  wide?: boolean;
  className?: string;
}) {
  return (
    <Modal
      aria-label={title}
      size={wide ? "xl" : "md"}
      className={cn("grid gap-4 p-5 text-sm [&>img]:max-h-[75vh] [&>img]:w-full [&>img]:object-contain", className)}
      closeOnBackdrop={false}
      dismissDisabled={dismissDisabled}
      onClose={close}
    >
      <header className="flex items-center justify-between">
        <DialogTitle className="text-lg">{title}</DialogTitle>
        <Button size="icon" variant="ghost" onClick={close} aria-label="关闭" disabled={dismissDisabled}>
          ×
        </Button>
      </header>
      {children}
    </Modal>
  );
}
