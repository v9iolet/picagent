import type { ComponentProps } from "react";
import { Label as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export function Label({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root className={cn("inline-flex items-center gap-2 text-sm font-medium peer-disabled:opacity-50", className)} {...props} />;
}
