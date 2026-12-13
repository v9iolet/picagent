import type { ComponentProps } from "react";
import { Toast as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export const ToastProvider = Primitive.Provider;
export const ToastClose = Primitive.Close;
export const ToastAction = Primitive.Action;
export const ToastTitle = Primitive.Title;
export const ToastDescription = Primitive.Description;

export function ToastViewport({ className, ...props }: ComponentProps<typeof Primitive.Viewport>) {
  return <Primitive.Viewport className={cn("fixed right-4 bottom-4 z-[150] m-0 grid list-none gap-2 p-0", className)} {...props} />;
}

export function Toast({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root className={cn("rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground shadow-md", className)} {...props} />;
}
