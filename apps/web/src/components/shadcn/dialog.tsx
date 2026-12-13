import type { ComponentProps } from "react";
import { Dialog as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export const DialogPortal = Primitive.Portal;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;

export function DialogOverlay({ className, ...props }: ComponentProps<typeof Primitive.Overlay>) {
  return <Primitive.Overlay className={cn("fixed inset-0 z-50 bg-black/50", className)} {...props} />;
}

export const dialogPanel = "fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[min(32rem,95vw)] -translate-1/2 gap-4 overflow-auto rounded-xl bg-card p-6 text-card-foreground shadow-lg";

export function DialogContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  // The legacy native dialog supplies its own top layer, backdrop and geometry.
  if (props.asChild) return <Primitive.Content asChild className={className} {...props} />;
  return <DialogPortal>
    <DialogOverlay />
    <Primitive.Content className={cn(dialogPanel, className)} {...props} />
  </DialogPortal>;
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("grid gap-2", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex justify-end gap-2", className)} {...props} />;
}
