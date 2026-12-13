import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { Icon } from "../pages/shared";
import { useToast } from "./ui/ToastProvider";

const AuthForm = lazy(() => import("./AuthForm").then(module => ({ default: module.AuthForm })));
const Modal = lazy(() => import("./ui/Modal").then(module => ({ default: module.Modal })));

export function AccountMenu() {
  const { user, logout } = useAuth();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"change_password" | "bind_email" | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);
  if (!user) return null;
  const admin = user.role === "admin";
  function showDialog(mode: "change_password" | "bind_email") {
    setOpen(false);
    setDialog(mode);
  }
  async function signOut() {
    setBusy(true);
    try { await logout(); }
    catch { showToast("退出登录失败，请重试", { tone: "error" }); }
    finally { setBusy(false); }
  }
  const title = dialog === "change_password" ? "修改密码" : "绑定邮箱";
  return <div className="pa-topbar-account" ref={container}>
    <button type="button" ref={trigger} className="pa-admin-pill" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name={admin ? "shield" : "user"} />{user.displayName || user.username}
    </button>
    {open && <div className="pa-account-menu">
      <strong>{user.username} · {admin ? "管理员" : "普通用户"}</strong>
      <span>{user.email || "未绑定邮箱"}</span>
      {!user.email && <button type="button" onClick={() => showDialog("bind_email")}>绑定邮箱</button>}
      <button type="button" onClick={() => showDialog("change_password")}>修改密码</button>
      <button type="button" disabled={busy} onClick={signOut}>退出登录</button>
    </div>}
    {dialog && <Suspense fallback={null}><Modal size="sm" className="login-card" aria-label={title} onClose={() => setDialog(null)}>
      <header className="pa-account-heading"><h2>{title}</h2><button type="button" className="pa-topbar-btn" onClick={() => setDialog(null)}>关闭</button></header>
      <AuthForm key={dialog} mode={dialog} onSuccess={() => {
        setDialog(null);
        showToast(dialog === "bind_email" ? "邮箱已绑定" : "密码已修改", { tone: "success" });
      }} />
      {dialog === "change_password" && !user.email && <button type="button" className="auth-send pa-bind-email" onClick={() => setDialog("bind_email")}>先绑定安全邮箱</button>}
    </Modal></Suspense>}
  </div>;
}
