import { QueryObserver, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { modelSettingsApi } from "../api/model-settings";
import { suiteApi } from "../api/suites";
import type { DraftScope } from "../lib/draft-scope";
import { createQueryClient, queryKeys } from "../lib/query";

export interface ConfigSnapshot<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
}

export function createConfigCache<T>(
  fetchConfig: () => Promise<T>,
  client = createQueryClient(),
  queryKey: QueryKey = ["config"],
  enabled = true,
) {
  // Settings expose an explicit retry action even for transient service errors.
  const options = { queryKey, queryFn: fetchConfig, enabled, retry: false, gcTime: Infinity };
  // Keep the imperative load/subscribe contract for non-React callers. Query owns
  // the data, request cancellation, error state and observer notifications.
  const observer = new QueryObserver(client, { ...options, enabled: false });
  // Keep these two small queries for the session. After clear(), even the
  // same account gets new query instances, so a late save cannot write back.
  const query = observer.getCurrentQuery();
  const isCurrent = () => client.getQueryCache().get(query.queryHash) === query;
  let snapshot: ConfigSnapshot<T> = { data: null, loading: false, error: null };
  function getSnapshot() {
    const state = isCurrent() ? query.state : undefined;
    const data = state?.data ?? null;
    const loading = state?.fetchStatus === "fetching";
    const error = state?.error ?? null;
    if (data !== snapshot.data || loading !== snapshot.loading || error !== snapshot.error) {
      snapshot = { data, loading, error };
    }
    return snapshot;
  }

  // Callers also rely on identical Promise<void> handles during a refresh.
  let pending: Promise<void> | undefined;
  function refresh(saved?: T): Promise<void> {
    if (!enabled || !isCurrent()) return Promise.resolve();
    if (saved !== undefined) {
      pending = undefined;
      void client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, saved);
      return Promise.resolve();
    }
    if (!pending) {
      const request = client.prefetchQuery({ ...options, staleTime: 0 }).finally(() => {
        if (pending === request) pending = undefined;
      });
      pending = request;
    }
    return pending;
  }

  return {
    options, getSnapshot, refresh,
    subscribe: (listener: () => void) => observer.subscribe(listener),
    load: () => pending ?? (getSnapshot().data !== null && !snapshot.error ? Promise.resolve() : refresh()),
  };
}

export function createAppConfig(client: QueryClient, scope: DraftScope) {
  const platforms = createConfigCache(suiteApi.listPlatforms, client, queryKeys.platforms(scope));
  const modelSettings = createConfigCache(modelSettingsApi.get, client, queryKeys.modelSettings(scope), scope !== "guest");
  return { platforms, modelSettings, refreshPlatforms: platforms.refresh, refreshModelSettings: modelSettings.refresh };
}
