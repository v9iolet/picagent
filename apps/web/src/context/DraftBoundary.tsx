import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useOptionalAuth } from "./AuthContext";
import { claimGuestDraft, draftScope, hasPendingClaim } from "../lib/draft-scope";
import { createDraftStores } from "../lib/workbench-store";

export const useDraftScope = () => draftScope(useOptionalAuth());

const DraftStores = createContext<ReturnType<typeof createDraftStores> | null>(null);
export function DraftStoresProvider({ children }: { children: ReactNode }) {
  const scope = useDraftScope();
  const stores = useMemo(() => createDraftStores(scope), [scope]);
  return <DraftStores.Provider key={scope} value={stores}>{children}</DraftStores.Provider>;
}

// A store keeps its in-flight saves and previews across navigation in this auth session.
export function useStudioStore<T>(area: string, create: () => T): T {
  const stores = useContext(DraftStores);
  const [store] = useState(() => stores ? stores.getOrCreate(area, create) : create());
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
  if (ready) return children;
  if (error) return <section>
    <p role="status">暂时无法恢复访客草稿，稍后可刷新重试。</p>
    <button type="button" onClick={() => setReady(true)}>暂时跳过恢复，进入工作台</button>
  </section>;
  return <p role="status">正在恢复本地草稿…</p>;
}
