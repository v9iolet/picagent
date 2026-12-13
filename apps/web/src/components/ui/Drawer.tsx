import { useId, type ReactNode } from "react";
import { Icon } from "../../pages/shared";
import { ModalFrame } from "./Modal";
import { SheetClose, SheetTitle } from "../shadcn/sheet";

interface DrawerProps {
  title: string;
  titleId?: string;
  eyebrow?: string;
  closeLabel?: string;
  onClose: () => void;
  dismissDisabled?: boolean;
  closeOnBackdrop?: boolean;
  className?: string;
  backdropClassName?: string;
  children: ReactNode;
}

export function Drawer({
  title, titleId, eyebrow, closeLabel = "关闭", onClose, dismissDisabled, closeOnBackdrop,
  className = "", backdropClassName = "", children,
}: DrawerProps) {
  const id = useId();
  return (
    <ModalFrame
      kind="sheet"
      as="aside"
      aria-labelledby={titleId ?? id}
      onClose={onClose}
      dismissDisabled={dismissDisabled}
      closeOnBackdrop={closeOnBackdrop}
      backdropClassName={`pa-drawer-backdrop ${backdropClassName}`}
      className={`pa-drawer ${className}`}
    >
      <header>
        <div>
          {eyebrow && <span>{eyebrow}</span>}
          <SheetTitle id={titleId ?? id}>{title}</SheetTitle>
        </div>
        <SheetClose aria-label={closeLabel} disabled={dismissDisabled}><Icon name="x" /></SheetClose>
      </header>
      {children}
    </ModalFrame>
  );
}
