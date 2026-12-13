import { useState } from "react";
import { Toast, ToastProvider as RadixToastProvider, ToastViewport } from "../shadcn/toast";
import { ModelSettingsMessage } from "../../pages/shared";
import type { Notification } from "./ToastProvider";

export default function ToastDisplay({ toast, onDismiss }: { toast: Notification; onDismiss: () => void }) {
  // The visible toast is already a live region. Avoid a second announcement.
  const [announcer] = useState(() => document.createDocumentFragment());
  return <RadixToastProvider label="通知" announcerContainer={announcer}>
    <Toast key={toast.id} open duration={toast.durationMs ?? Infinity}
      role={toast.tone === "error" ? "alert" : "status"} className="max-w-[min(420px,90vw)] wrap-anywhere data-[tone=error]:bg-destructive [&_a]:underline" data-tone={toast.tone}
      onOpenChange={open => { if (!open) onDismiss(); }}>
      <ModelSettingsMessage message={toast.message} />
    </Toast>
    <ToastViewport label="通知 ({hotkey})" />
  </RadixToastProvider>;
}
