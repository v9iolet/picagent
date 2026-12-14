import type { ComponentProps } from "react";
import { Check, ChevronRight, Circle } from "lucide-react";
import { DropdownMenu as Primitive } from "radix-ui";
import { cn } from "@/lib/utils";

export const DropdownMenu = Primitive.Root;
export const DropdownMenuTrigger = Primitive.Trigger;
export const DropdownMenuGroup = Primitive.Group;
export const DropdownMenuRadioGroup = Primitive.RadioGroup;
export const DropdownMenuSub = Primitive.Sub;
export const DropdownMenuPortal = Primitive.Portal;

const panel = "z-[100] min-w-36 overflow-auto rounded-lg border border-solid border-border bg-popover p-1 text-popover-foreground shadow-lg";
const item = "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none focus:bg-accent data-disabled:pointer-events-none data-disabled:opacity-50";

type ContentProps = ComponentProps<typeof Primitive.Content> & {
  container?: ComponentProps<typeof Primitive.Portal>["container"];
};

export function DropdownMenuContent({ className, container, sideOffset = 4, ...props }: ContentProps) {
  return <Primitive.Portal container={container}>
    <Primitive.Content sideOffset={sideOffset} className={cn(panel, "max-h-(--radix-dropdown-menu-content-available-height)", className)} {...props} />
  </Primitive.Portal>;
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item className={cn(item, className)} {...props} />;
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
  return <Primitive.Label className={cn("px-2 py-1.5 text-xs font-medium text-muted-foreground", className)} {...props} />;
}

export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof Primitive.Separator>) {
  return <Primitive.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}

export function DropdownMenuCheckboxItem({ children, className, ...props }: ComponentProps<typeof Primitive.CheckboxItem>) {
  return <Primitive.CheckboxItem className={cn(item, "pl-8", className)} {...props}>
    <Primitive.ItemIndicator className="absolute left-2"><Check size={14} /></Primitive.ItemIndicator>
    {children}
  </Primitive.CheckboxItem>;
}

export function DropdownMenuRadioItem({ children, className, ...props }: ComponentProps<typeof Primitive.RadioItem>) {
  return <Primitive.RadioItem className={cn(item, "pl-8", className)} {...props}>
    <Primitive.ItemIndicator className="absolute left-2"><Circle size={10} className="fill-current!" /></Primitive.ItemIndicator>
    {children}
  </Primitive.RadioItem>;
}

export function DropdownMenuSubTrigger({ children, className, ...props }: ComponentProps<typeof Primitive.SubTrigger>) {
  return <Primitive.SubTrigger className={cn(item, className)} {...props}>
    {children}<ChevronRight className="ml-auto" size={14} />
  </Primitive.SubTrigger>;
}

export function DropdownMenuSubContent({ className, ...props }: ComponentProps<typeof Primitive.SubContent>) {
  return <Primitive.SubContent className={cn(panel, className)} {...props} />;
}
