import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { Dialog, DialogContent } from "../shadcn/dialog";
import { Sheet, SheetContent } from "../shadcn/sheet";
import "./ui.css";

type DialogName = { "aria-label": string } | { "aria-labelledby": string };

export type ModalProps = DialogName & HTMLAttributes<HTMLElement> & {
  onClose: () => void;
  dismissDisabled?: boolean;
  closeOnBackdrop?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
  backdropClassName?: string;
  as?: "section" | "aside";
};

export function Modal(props: ModalProps) {
  return <ModalFrame {...props} kind="dialog" />;
}

export function ModalFrame({
  kind,
  onClose, dismissDisabled = false, closeOnBackdrop = true, size = "md",
  backdropClassName = "", className = "", as: Panel = "section",
  "aria-label": label, "aria-labelledby": labelledBy, children, ...panelProps
}: ModalProps & { kind: "dialog" | "sheet" }) {
  const Root = kind === "sheet" ? Sheet : Dialog;
  const Content = kind === "sheet" ? SheetContent : DialogContent;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closingRef = useRef(false);
  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    closingRef.current = false;
    dialog.showModal();
    return () => {
      closingRef.current = true;
      dialog.close();
    };
  }, []);

  // showModal owns document inertness and restores focus. A second modal
  // layer would also aria-hide the entire workspace behind the native dialog.
  return createPortal(
    <Root open modal={false} onOpenChange={open => { if (!open && !dismissDisabled) onClose(); }}>
      <Content asChild onEscapeKeyDown={event => { if (dismissDisabled) event.preventDefault(); }}
        onInteractOutside={event => event.preventDefault()}>
        <dialog
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          aria-labelledby={labelledBy}
          className={`pa-modal-backdrop ${backdropClassName}`.trim()}
          onCancel={(event) => {
            event.preventDefault();
            if (!dismissDisabled && event.target === event.currentTarget) onClose();
          }}
          onClose={(event) => {
            const dialog = dialogRef.current;
            // Native close requests can be non-cancelable while React still renders the modal.
            if (!closingRef.current && event.target === event.currentTarget && dialog && !dialog.open) {
              dialog.showModal();
            }
          }}
          onMouseDown={(event) => {
            if (closeOnBackdrop && !dismissDisabled && event.target === event.currentTarget) onClose();
          }}
        >
          <Panel {...panelProps} aria-labelledby={panelProps.role === "alertdialog" ? labelledBy : undefined}
            className={`pa-modal pa-modal-${size} ${className}`.trim()}>
            {children}
          </Panel>
        </dialog>
      </Content>
    </Root>,
    document.body,
  );
}
