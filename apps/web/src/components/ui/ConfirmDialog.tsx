import { useId, type ReactNode } from "react";
import { Icon } from "../../pages/shared";
import { Button, buttonVariants } from "../shadcn/button";
import { Modal } from "./Modal";
import { AlertDialog, AlertDialogAction, AlertDialogDescription, AlertDialogTitle } from "../shadcn/alert-dialog";

interface ConfirmDialogProps {
  title: string;
  titleId?: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
  closeLabel?: string;
  danger?: boolean;
  loading?: boolean;
}

export function ConfirmDialog({
  title, titleId, eyebrow, children, onClose, onConfirm, confirmLabel = "确认",
  closeLabel = "关闭确认弹窗", danger = false, loading = false,
}: ConfirmDialogProps) {
  const id = useId();
  // The native dialog already makes the background inert. AlertDialogContent
  // would also hide the underlying batch from the accessibility tree.
  return (
    <AlertDialog open onOpenChange={open => { if (!open && !loading) onClose(); }}>
      <Modal size="sm" aria-labelledby={titleId ?? id} onClose={onClose} dismissDisabled={loading}
        role="alertdialog" aria-describedby={id + "-description"}
        className="grid gap-4 p-5">
        <header className="flex items-start justify-between gap-4">
          <div>
            {eyebrow && <span className="text-xs text-muted-foreground">{eyebrow}</span>}
            <AlertDialogTitle className="text-lg font-semibold" id={titleId ?? id}>{title}</AlertDialogTitle>
          </div>
          <AlertDialogAction className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label={closeLabel} disabled={loading}>
            <Icon name="x" />
          </AlertDialogAction>
        </header>
        <AlertDialogDescription id={id + "-description"} className="text-sm leading-relaxed wrap-anywhere text-secondary-foreground">{children}</AlertDialogDescription>
        <div className="flex justify-end gap-2">
          <AlertDialogAction className={buttonVariants({ variant: "outline" })} disabled={loading}>取消</AlertDialogAction>
          <Button variant={danger ? "destructive" : "default"} type="button" disabled={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </Modal>
    </AlertDialog>
  );
}
