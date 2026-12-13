import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useOptionalAuth } from "../context/AuthContext";
import { sanitizeNextPath } from "../context/auth-navigation";

export function useGuestPreview() {
  const auth = useOptionalAuth();
  // Standalone editors have no auth provider or router. Only a guarded
  // guest action needs the current location, at the time of the action.
  const router = useRouter({ warn: !!auth });
  const guest = Boolean(auth?.authEnabled && !auth.authenticated);
  return {
    guest,
    allowAction() {
      if (guest) {
        const next = sanitizeNextPath(router.state.location.href);
        void router.navigate({ to: "/login", search: { next, reason: "action" } });
      }
      return !guest;
    },
  };
}

export function GuestPreviewEmptyState({ name, description, variant = "panel" }: {
  name: string; description: string; variant?: "page" | "panel";
}) {
  const next = useLocation({ select: location => sanitizeNextPath(location.href) });
  return <section className={'guest-preview guest-preview-' + variant}>
    <strong>登录后查看{name}</strong>
    <p>{description}</p>
    <Link to="/login" search={{ next }}>前往登录</Link>
    <Link to="/register" search={{ next }}>注册账号</Link>
  </section>;
}
