import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useOptionalAuth } from "./AuthContext";
import { claimGuestDraft, draftScope, hasPendingClaim } from "../lib/draft-scope";

export const useDraftScope = () => draftScope(useOptionalAuth());

const DraftStores = createContext<Map<string, unknown> | null>(null);
export function DraftStoresProvider({ children }: { children: ReactNode }) {
  const [stores] = useState(() => new Map<string, unknown>());
  return <DraftStores.Provider value={stores}>{children}</DraftStores.Provider>;
}

// A store keeps its in-flight saves and previews across navigation in this auth session.
export function useStudioStore<T>(area: string, create: () => T): T {
  const stores = useContext(DraftStores);
  const [store] = useState(() => {
    if (stores?.has(area)) return stores.get(area) as T;
    const next = create();
    stores?.set(area, next);
    return next;
  });
  return store;
}

export function DraftBoundary({ area, children }: { area: string; children: ReactNode }) {
  const scope = useDraftScope();
  const [ready, setReady] = useState(() => !area || !scope.startsWith("user:") || !hasPendingClaim(area));
  const [error, setError] = useState(false);
  useEffect(() => {
    if (ready) return;
    let active = true;
    claimGuestDraft(area, scope).then(() => { if (active) setReady(true); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [area, scope, ready]);
  return ready ? children : <p role="status">{error ? "本地草稿恢复失败，请刷新重试。" : "正在恢复本地草稿…"}</p>;
}
