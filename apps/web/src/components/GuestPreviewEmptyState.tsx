import { Button } from "./shadcn/button";
import { Card } from "./shadcn/card";
import { cn } from "../lib/utils";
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
  return <Card className={cn("guest-preview justify-items-center gap-2 px-4 text-center", variant === "page" && "guest-preview-page mx-auto mt-16 w-fit max-w-full px-12 py-10")}>
    <strong className="text-base">登录后查看{name}</strong>
    <p className="text-muted-foreground">{description}</p>
    <div className="mt-2 flex flex-wrap justify-center gap-2">
      <Button asChild><Link to="/login" search={{ next }}>前往登录</Link></Button>
      <Button asChild variant="outline"><Link to="/register" search={{ next }}>注册账号</Link></Button>
    </div>
  </Card>;
}
