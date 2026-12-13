import { lazy, Suspense } from "react";
import { AuthProvider } from "../context/AuthContext";
import "./App.css";

// Fetch the router and its validators while the session request is in flight.
const SessionRouter = lazy(() => import("./SessionRouter"));

export function App() {
  return <AuthProvider>
    <Suspense fallback={<main className="pa-route-state" role="status">正在验证登录状态…</main>}>
      <SessionRouter />
    </Suspense>
  </AuthProvider>;
}
