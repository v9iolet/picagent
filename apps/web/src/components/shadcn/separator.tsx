import type { ComponentProps } from "react";
import { Separator as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export function Separator({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root decorative className={cn("shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px", className)} {...props} />;
}
