import { useEffect, useState, type ReactNode } from "react";
import { useOptionalAuth } from "./AuthContext";
import { claimGuestDraft, draftScope, hasPendingClaim } from "../lib/draft-scope";

export const useDraftScope = () => draftScope(useOptionalAuth());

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
  if (error) return <section className="grid justify-items-center gap-3 p-8 [&_button]:underline">
    <p role="status">暂时无法恢复访客草稿，稍后可刷新重试。</p>
    <button type="button" onClick={() => setReady(true)}>暂时跳过恢复，进入工作台</button>
  </section>;
  return <p role="status">正在恢复本地草稿…</p>;
}
