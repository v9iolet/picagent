import type { ComponentProps } from "react";
import { Popover as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;
export const PopoverAnchor = Primitive.Anchor;
export const PopoverClose = Primitive.Close;

export function PopoverContent({ className, align = "center", sideOffset = 6, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal>
    <Primitive.Content align={align} sideOffset={sideOffset}
      className={cn("z-[100] w-72 rounded-lg border border-solid border-border bg-popover p-4 text-popover-foreground shadow-lg", className)}
      {...props} />
  </Primitive.Portal>;
}
