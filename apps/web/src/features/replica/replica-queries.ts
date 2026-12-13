import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { DraftScope } from "../../lib/draft-scope";
import { queryKeys } from "../../lib/query";
import { replicaApi, type ReplicaStudioState } from "./replica-types";

export const replicaKeys = {
  state: (scope: DraftScope, id?: string) => ["replica", scope, id] as const,
  history: (scope: DraftScope) => queryKeys.history(scope, "replica"),
};

export function replicaInterval(state?: Pick<ReplicaStudioState, "pipeline" | "cards">) {
  return state && (state.pipeline?.status === "running" ||
    state.cards.some(card => card.taskStatus === "generating" || card.taskStatus === "refining")) ? 2500 : false;
}

export function replicaOptions(scope: DraftScope, id?: string) {
  return queryOptions({
    queryKey: replicaKeys.state(scope, id),
    enabled: !!id && scope !== "guest",
    queryFn: ({ signal }) => replicaApi.state(id!, signal),
    staleTime: 0,
    retry: false,
    refetchInterval: query => replicaInterval(query.state.data),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !!replicaInterval(query.state.data),
  });
}

export function useReplicaState(scope: DraftScope, id?: string) {
  return useQuery(replicaOptions(scope, id));
}

export function replicaCache(client: QueryClient, scope: DraftScope) {
  const history = () => client.invalidateQueries({ queryKey: replicaKeys.history(scope), refetchType: "none" });
  const batch = (id: string) => ({ queryKey: replicaKeys.state(scope, id), exact: true });
  return {
    async refresh(id: string) {
      await client.cancelQueries(batch(id));
      await Promise.all([history(), client.invalidateQueries(batch(id))]);
    },
    invalidate(id: string) {
      return client.invalidateQueries({ ...batch(id), refetchType: "none" });
    },
    remove(id: string) {
      client.removeQueries(batch(id));
      void history();
    },
  };
}

export function useReplicaCache(scope: DraftScope) {
  return replicaCache(useQueryClient(), scope);
}
