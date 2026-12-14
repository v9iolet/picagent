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
      backdropClassName={`justify-items-end p-0 ${backdropClassName}`}
      className={`flex h-full max-w-[460px] flex-col rounded-none ${className}`}
    >
      <header className="flex shrink-0 items-start justify-between border-b p-5 [&_h2]:text-lg [&_h2]:font-semibold [&_span]:text-muted-foreground">
        <div>
          {eyebrow && <span>{eyebrow}</span>}
          <SheetTitle id={titleId ?? id}>{title}</SheetTitle>
        </div>
        <SheetClose className="grid size-8 place-items-center rounded-md hover:bg-muted" aria-label={closeLabel} disabled={dismissDisabled}><Icon name="x" /></SheetClose>
      </header>
      {children}
    </ModalFrame>
  );
}
