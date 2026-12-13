import type { ComponentProps } from "react";
import { AlertDialog as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";
import { dialogPanel } from "./dialog";

export const AlertDialog = Primitive.Root;
export const AlertDialogTrigger = Primitive.Trigger;
export const AlertDialogAction = Primitive.Action;
export const AlertDialogCancel = Primitive.Cancel;
export const AlertDialogTitle = Primitive.Title;
export const AlertDialogDescription = Primitive.Description;
export { DialogHeader as AlertDialogHeader, DialogFooter as AlertDialogFooter } from "./dialog";

export function AlertDialogContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  if (props.asChild) return <Primitive.Content className={className} {...props} />;
  return <Primitive.Portal>
    <Primitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
    <Primitive.Content className={cn(dialogPanel, "max-w-[440px]", className)} {...props} />
  </Primitive.Portal>;
}
