import type { ComponentProps } from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { Select as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

export const Select = Primitive.Root;
export const SelectValue = Primitive.Value;
export const SelectGroup = Primitive.Group;
export const SelectSeparator = Primitive.Separator;

export function SelectLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
  return <Primitive.Label className={cn("px-2 py-1.5 text-xs text-muted-foreground", className)} {...props} />;
}

export function SelectTrigger({ children, className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger className={cn(
    "inline-flex h-8 w-full items-center justify-between gap-2 rounded-md border border-solid border-input bg-card px-3 text-sm disabled:opacity-50 aria-invalid:border-destructive",
    className,
  )} {...props}>
    {children}
    <Primitive.Icon asChild><ChevronDown size={14} /></Primitive.Icon>
  </Primitive.Trigger>;
}

type ContentProps = ComponentProps<typeof Primitive.Content> & {
  container?: ComponentProps<typeof Primitive.Portal>["container"];
};

export function SelectContent({ children, className, container, position = "popper", ...props }: ContentProps) {
  return <Primitive.Portal container={container}>
    <Primitive.Content position={position} sideOffset={4} className={cn(
      "z-[100] max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border border-solid border-border bg-popover text-popover-foreground shadow-lg",
      className,
    )} {...props}>
      <Primitive.ScrollUpButton className="flex justify-center"><ChevronUp size={14} /></Primitive.ScrollUpButton>
      <Primitive.Viewport className="p-1">{children}</Primitive.Viewport>
      <Primitive.ScrollDownButton className="flex justify-center"><ChevronDown size={14} /></Primitive.ScrollDownButton>
    </Primitive.Content>
  </Primitive.Portal>;
}

export function SelectItem({ children, className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item className={cn(
    "relative flex cursor-default items-center rounded-sm py-1.5 pr-8 pl-2 text-sm outline-none select-none focus:bg-accent data-disabled:opacity-50",
    className,
  )} {...props}>
    <Primitive.ItemText>{children}</Primitive.ItemText>
    <Primitive.ItemIndicator className="absolute right-2"><Check size={14} /></Primitive.ItemIndicator>
  </Primitive.Item>;
}
