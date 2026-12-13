import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Toast, ToastProvider as RadixToastProvider, ToastViewport } from "../shadcn/toast";
import { ModelSettingsMessage } from "../../pages/shared";
import "./Toast.css";

type ToastOptions = { durationMs?: number | null; tone?: "info" | "success" | "error" };
type Notification = { id: number; message: string; durationMs: number | null; tone: NonNullable<ToastOptions["tone"]> };
const ToastContext = createContext<{
  showToast: (message: string, options?: ToastOptions) => void;
  dismissToast: () => void;
} | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Notification | null>(null);
  const nextId = useRef(0);
  // The visible toast is already a live region. Avoid a second announcement.
  const [announcer] = useState(() => document.createDocumentFragment());
  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string, { durationMs = 2400, tone = "info" }: ToastOptions = {}) => {
    setToast({ id: ++nextId.current, message, tone, durationMs: message.includes("配置 → 偏好设置") ? null : durationMs });
  }, []);
  const actions = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={actions}>
      {children}
      <RadixToastProvider label="通知" announcerContainer={announcer}>
        {toast && <Toast key={toast.id} open duration={toast.durationMs ?? Infinity}
          role={toast.tone === "error" ? "alert" : "status"} className="suite-toast show" data-tone={toast.tone}
          onOpenChange={open => { if (!open) setToast(current => current === toast ? null : current); }}>
          <ModelSettingsMessage message={toast.message} />
        </Toast>}
        <ToastViewport label="通知 ({hotkey})" />
      </RadixToastProvider>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const actions = useContext(ToastContext);
  if (!actions) throw new Error("useToast requires ToastProvider");
  return actions;
}
