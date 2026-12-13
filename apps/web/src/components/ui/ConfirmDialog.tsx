import { useId, type ReactNode } from "react";
import { Icon } from "../../pages/shared";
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
        backdropClassName="style-library-modal-backdrop" className="style-delete-confirm-modal">
        <header>
          <div>
            {eyebrow && <span className="style-library-modal-kicker">{eyebrow}</span>}
            <AlertDialogTitle id={titleId ?? id}>{title}</AlertDialogTitle>
          </div>
          <AlertDialogAction className="icon-btn" aria-label={closeLabel} disabled={loading}>
            <Icon name="x" />
          </AlertDialogAction>
        </header>
        <AlertDialogDescription id={id + "-description"} className="style-delete-confirm-desc">{children}</AlertDialogDescription>
        <div className="style-delete-confirm-actions">
          <AlertDialogAction className="btn" disabled={loading}>取消</AlertDialogAction>
          <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} type="button" disabled={loading} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </Modal>
    </AlertDialog>
  );
}
