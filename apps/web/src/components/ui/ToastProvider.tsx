import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

const ToastDisplay = lazy(() => import("./ToastDisplay"));

type ToastOptions = { durationMs?: number | null; tone?: "info" | "success" | "error" };
export type Notification = { id: number; message: string; durationMs: number | null; tone: NonNullable<ToastOptions["tone"]> };
const ToastContext = createContext<{
  showToast: (message: string, options?: ToastOptions) => void;
  dismissToast: () => void;
} | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Notification | null>(null);
  const nextId = useRef(0);
  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string, { durationMs = 2400, tone = "info" }: ToastOptions = {}) => {
    setToast({ id: ++nextId.current, message, tone, durationMs: message.includes("配置 → 偏好设置") ? null : durationMs });
  }, []);
  const actions = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={actions}>
      {children}
      {toast && <Suspense fallback={null}>
        <ToastDisplay toast={toast} onDismiss={() => setToast(current => current === toast ? null : current)} />
      </Suspense>}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const actions = useContext(ToastContext);
  if (!actions) throw new Error("useToast requires ToastProvider");
  return actions;
}
