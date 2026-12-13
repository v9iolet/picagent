import type { ComponentProps } from "react";
import { Check, Minus } from "lucide-react";
import { Checkbox as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export function Checkbox({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root className={cn(
    "peer inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-solid border-input bg-card p-0 disabled:opacity-50 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground! data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground!",
    className,
  )} {...props}>
    <Primitive.Indicator className="group text-primary-foreground">
      <Check className="size-3! group-data-[state=indeterminate]:hidden" />
      <Minus className="size-3! group-data-[state=checked]:hidden" />
    </Primitive.Indicator>
  </Primitive.Root>;
}
