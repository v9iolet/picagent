import type { ReactNode } from "react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from "./shadcn/alert-dialog";
import { Button } from "./shadcn/button";

export function ConfirmAction({ title, description, busy, confirmLabel, onConfirm, onCancel, disabled, danger = true, children }: {
  title: string; description: string; busy: boolean; confirmLabel: string; onConfirm(): void; onCancel(): void;
  disabled?: boolean; danger?: boolean; children?: ReactNode;
}) {
  return <AlertDialog open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <AlertDialogContent className="wrap-anywhere">
      <AlertDialogTitle className="text-lg">{title}</AlertDialogTitle>
      <AlertDialogDescription className="text-sm leading-relaxed text-secondary-foreground">{description}</AlertDialogDescription>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (!busy && !disabled) onConfirm();
      }}>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel asChild><Button type="button" variant="outline" disabled={busy}>取消</Button></AlertDialogCancel>
          <Button type="submit" variant={danger ? "destructive" : "default"} disabled={busy || disabled}>
            {busy ? "处理中…" : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </form>
    </AlertDialogContent>
  </AlertDialog>;
}
