import { useOptionalAuth } from "../context/AuthContext";
import { authLink, currentPath } from "../context/auth-navigation";

export function requireAuthForAction(auth: { authEnabled: boolean; authenticated: boolean } | null, navigate = (url: string) => location.assign(url)) {
  if (!auth?.authEnabled || auth.authenticated) return true;
  navigate(authLink("/login", currentPath(), "action"));
  return false;
}

export function useGuestPreview() {
  const auth = useOptionalAuth();
  return {
    guest: Boolean(auth?.authEnabled && !auth.authenticated),
    allowAction: (navigate?: (url: string) => void) => requireAuthForAction(auth, navigate),
  };
}

export function GuestPreviewEmptyState({ name, description, variant = "panel" }: {
  name: string; description: string; variant?: "page" | "panel";
}) {
  return <section className={'guest-preview guest-preview-' + variant}>
    <strong>登录后查看{name}</strong>
    <p>{description}</p>
    <a href={authLink("/login", currentPath())}>前往登录</a>
    <a href={authLink("/register", currentPath())}>注册账号</a>
  </section>;
}
