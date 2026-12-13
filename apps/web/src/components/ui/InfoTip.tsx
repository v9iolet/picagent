import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Tooltip as Primitive } from "radix-ui";
import { Icon } from "../../pages/shared";

const { Root: Tooltip, Arrow: TooltipArrow, Provider: TooltipProvider, Trigger: TooltipTrigger } = Primitive;
const TooltipContent = lazy(() => import("../shadcn/tooltip").then(module => ({ default: module.TooltipContent })));

export interface InfoTipProps {
  /** Optional short bold heading displayed at the top of the popover */
  title?: string;
  /** Popover body copy or content */
  content: ReactNode;
  /** Accessible aria-label on the trigger button */
  label?: string;
  /** Preferred vertical placement (auto-flips when near viewport edge) */
  placement?: "bottom" | "top";
  /** Preferred horizontal alignment relative to the trigger */
  align?: "center" | "start" | "end";
  /** Additional className on the anchor wrapper */
  className?: string;
  /** Additional className on the popover element */
  popoverClassName?: string;
  /** Optional explicit popover id (used for aria-controls / aria-describedby) */
  id?: string;
}

export function InfoTip({
  title, content, label, placement = "bottom", align = "center", className = "", popoverClassName, id,
}: InfoTipProps) {
  const generatedId = useId();
  const popoverId = id ?? generatedId;
  const trigger = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<"hover" | "pinned" | null>(null);
  const open = mode !== null;
  const leaveTimer = useRef<number>(0);
  const cancelLeave = () => window.clearTimeout(leaveTimer.current);
  useEffect(() => cancelLeave, []);
  // A pointer can jump away in one move, with no subsequent movement for
  // Radix's hover grace area to observe. Keep the old transfer delay.
  function leave() {
    cancelLeave();
    leaveTimer.current = window.setTimeout(() => setMode(current => current === "hover" ? null : current), 120);
  }

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={open} onOpenChange={next => {
        if (mode !== "pinned") setMode(next ? "hover" : null);
      }}>
        <span className={`relative inline-flex shrink-0 items-center align-middle ${className}`.trim()}>
          <TooltipTrigger
            ref={trigger}
            type="button"
            className="grid size-5 place-items-center rounded-full text-zinc-400 hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground [&_svg]:size-3.5"
            aria-label={label ?? (title ? `${title}说明` : "查看说明")}
            aria-expanded={open}
            aria-controls={open ? popoverId : undefined}
            onFocus={event => event.preventDefault()}
            onBlur={() => setMode(null)}
            onPointerEnter={cancelLeave}
            onPointerLeave={leave}
            onPointerDown={event => { if (open) event.preventDefault(); }}
            onClick={event => {
              event.stopPropagation();
              setMode(open ? null : "pinned");
            }}
          >
            <Icon name="info" />
          </TooltipTrigger>
        </span>
        {open && <Suspense fallback={null}><TooltipContent
          id={popoverId}
          container={trigger.current?.closest("dialog[open]")}
          className={["z-[140] w-[292px] max-w-[calc(100vw-24px)] border border-input text-left font-normal leading-relaxed", popoverClassName].filter(Boolean).join(" ")}
          side={placement}
          sideOffset={2}
          arrowPadding={8}
          align={align}
          alignOffset={align === "center" ? 0 : -6}
          sticky="always"
          onPointerEnter={cancelLeave}
          onPointerLeave={leave}
          onMouseDown={event => { event.preventDefault(); setMode("pinned"); }}
          onPointerDownOutside={event => {
            if (trigger.current?.contains(event.target as Node)) event.preventDefault();
            else setMode(null);
          }}
          onEscapeKeyDown={event => {
            event.preventDefault();
            event.stopPropagation();
            setMode(null);
            trigger.current?.focus({ preventScroll: true });
          }}
        >
          {title && <div className="mb-1 flex items-center gap-1.5 font-semibold"><Icon name="info" /><span>{title}</span></div>}
          <div className="wrap-anywhere text-secondary-foreground">{content}</div>
          <TooltipArrow className="fill-card stroke-input" width={12} height={6} />
        </TooltipContent></Suspense>}
      </Tooltip>
    </TooltipProvider>
  );
}
