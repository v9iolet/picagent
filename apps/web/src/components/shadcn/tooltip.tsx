import type { ComponentProps } from "react";
import { Tooltip as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export const TooltipProvider = Primitive.Provider;
export const Tooltip = Primitive.Root;
export const TooltipTrigger = Primitive.Trigger;
export const TooltipArrow = Primitive.Arrow;

type ContentProps = ComponentProps<typeof Primitive.Content> & {
  container?: ComponentProps<typeof Primitive.Portal>["container"];
};

export function TooltipContent({ className, container, sideOffset = 6, ...props }: ContentProps) {
  return <Primitive.Portal container={container}>
    <Primitive.Content sideOffset={sideOffset} collisionPadding={12}
      className={cn("z-50 rounded-lg bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg", className)}
      {...props} />
  </Primitive.Portal>;
}
