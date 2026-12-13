import { RouteState } from "./RouteState";
import { lazy, Suspense } from "react";
import { AuthProvider } from "../context/AuthContext";

// Fetch the router and its validators while the session request is in flight.
const SessionRouter = lazy(() => import("./SessionRouter"));

export function App() {
  return <AuthProvider>
    <Suspense fallback={<RouteState loading>正在验证登录状态…</RouteState>}>
      <SessionRouter />
    </Suspense>
  </AuthProvider>;
}
