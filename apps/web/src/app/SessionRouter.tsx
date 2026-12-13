import { RouteState } from "./RouteState";
import { Button } from "../components/shadcn/button";
import { useLayoutEffect, useRef } from "react";
import { RouterProvider } from "@tanstack/react-router";
import { useAuth } from "../context/AuthContext";
import { isPreviewPath, sanitizeNextPath } from "../context/auth-navigation";
import { router } from "./router";

export default function SessionRouter() {
  const auth = useAuth();
  const previous = useRef(auth);
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = auth;
    // RouterProvider has already installed the new identity. Never run a
    // sign-out redirect with the previous user's beforeLoad context.
    if (last.status !== "ready" || auth.status !== "ready") return;
    if (last.authenticated && !auth.authenticated) {
      const next = router.state.location.href;
      if (auth.notice) {
        void router.navigate({ to: "/login", search: { next: sanitizeNextPath(next) }, replace: true });
        return;
      }
      if (!isPreviewPath(next)) {
        void router.navigate({ to: "/", replace: true });
        return;
      }
    }
    if (last.authenticated !== auth.authenticated || last.authEnabled !== auth.authEnabled ||
        last.user?.id !== auth.user?.id || last.user?.role !== auth.user?.role) {
      void router.invalidate();
    }
  }, [auth]);

  if (auth.status === "loading") return <RouteState loading>正在验证登录状态…</RouteState>;
  if (auth.status === "error") return (
    <RouteState>
      <span role="alert">无法验证登录状态，请检查网络连接后重试。</span>
      <Button variant="outline" type="button" onClick={auth.retry}>重新验证</Button>
    </RouteState>
  );
  return <RouterProvider router={router} context={{ auth }} />;
}
