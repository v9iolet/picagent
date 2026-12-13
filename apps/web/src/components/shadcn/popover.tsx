import type { ComponentProps } from "react";
import { Popover as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;
export const PopoverAnchor = Primitive.Anchor;
export const PopoverClose = Primitive.Close;

type ContentProps = ComponentProps<typeof Primitive.Content> & {
  container?: ComponentProps<typeof Primitive.Portal>["container"];
};

export function PopoverContent({ className, container, align = "center", sideOffset = 6, ...props }: ContentProps) {
  return <Primitive.Portal container={container}>
    <Primitive.Content align={align} sideOffset={sideOffset}
      className={cn("z-[100] w-72 rounded-lg border border-solid border-border bg-popover p-4 text-popover-foreground shadow-lg", className)}
      {...props} />
  </Primitive.Portal>;
}
