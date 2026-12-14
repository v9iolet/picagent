import { useId, type ReactElement } from "react";
import { Slot } from "radix-ui";
import { Label } from "./shadcn/label";

export function Field({ label, error, children }: { label: string; error?: string; children: ReactElement }) {
  const id = useId();
  return <div className="grid min-w-0 gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Slot.Root id={id} aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined}>{children}</Slot.Root>
    <div className="min-h-4">{error && <p id={id + "-error"} role="alert" className="text-xs text-destructive">{error}</p>}</div>
  </div>;
}
