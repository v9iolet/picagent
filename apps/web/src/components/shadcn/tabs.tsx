import type { ComponentProps } from "react";
import { Tabs as Primitive } from "radix-ui";
import { cn } from "../../lib/utils";

export function Tabs({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root className={cn("flex flex-col gap-3", className)} {...props} />;
}

export function TabsList({ className, ...props }: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List className={cn("inline-flex w-fit items-center rounded-lg bg-muted p-1", className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger className={cn("rounded-md border-0 bg-transparent px-3 py-1 text-sm disabled:opacity-50 data-[state=active]:bg-card data-[state=active]:shadow-sm", className)} {...props} />;
}

export function TabsContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Content className={cn("min-w-0 flex-1", className)} {...props} />;
}
