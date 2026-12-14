import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { DialogContent, DialogOverlay, DialogPortal } from "./dialog";
import { Dialog as Primitive } from "radix-ui";

export {
  Dialog as Sheet, DialogTrigger as SheetTrigger, DialogClose as SheetClose,
  DialogTitle as SheetTitle, DialogDescription as SheetDescription,
  DialogHeader as SheetHeader, DialogFooter as SheetFooter,
} from "./dialog";

const sheetVariants = cva("fixed z-50 flex flex-col gap-4 overflow-auto bg-card p-5 text-card-foreground shadow-lg", {
  variants: {
    side: {
      right: "inset-y-0 right-0 w-full max-w-[460px]",
      left: "inset-y-0 left-0 w-full max-w-[460px]",
      top: "inset-x-0 top-0 max-h-[90dvh]",
      bottom: "inset-x-0 bottom-0 max-h-[90dvh]",
    },
  },
  defaultVariants: { side: "right" },
});

export function SheetContent({ side, className, ...props }: ComponentProps<typeof Primitive.Content> & VariantProps<typeof sheetVariants>) {
  if (props.asChild) return <DialogContent className={className} {...props} />;
  return <DialogPortal>
    <DialogOverlay />
    <Primitive.Content className={cn(sheetVariants({ side }), className)} {...props} />
  </DialogPortal>;
}
