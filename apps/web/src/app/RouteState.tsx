import type { ReactNode } from "react";

export function RouteState({ children, loading }: { children: ReactNode; loading?: boolean }) {
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-4 p-6 text-center text-muted-foreground"
      role={loading ? "status" : undefined}>
      {children}
    </main>
  );
}
