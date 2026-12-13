import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { DraftScope } from "../../lib/draft-scope";
import { queryKeys } from "../../lib/query";
import { aplusApi, type AplusStudioState } from "./aplus-studio";

export const aplusKeys = {
  state: (scope: DraftScope, id?: string) => ["aplus", scope, id] as const,
  history: (scope: DraftScope) => queryKeys.history(scope, "aplus"),
};

export function aplusInterval(state?: Pick<AplusStudioState, "pipeline" | "cards">) {
  return state && (state.pipeline?.status === "running" ||
    state.cards.some(card => card.taskStatus === "generating" || card.taskStatus === "refining")) ? 2000 : false;
}

export function aplusOptions(scope: DraftScope, id?: string) {
  return queryOptions({
    queryKey: aplusKeys.state(scope, id),
    enabled: !!id && scope !== "guest",
    queryFn: ({ signal }) => aplusApi.state(id!, signal),
    staleTime: 0,
    retry: false,
    refetchInterval: query => aplusInterval(query.state.data),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !!aplusInterval(query.state.data),
  });
}

export function useAplusState(scope: DraftScope, id?: string) {
  return useQuery(aplusOptions(scope, id));
}

export function aplusCache(client: QueryClient, scope: DraftScope) {
  const history = () => client.invalidateQueries({ queryKey: aplusKeys.history(scope), refetchType: "none" });
  const batch = (id: string) => ({ queryKey: aplusKeys.state(scope, id), exact: true });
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

export function useAplusCache(scope: DraftScope) {
  return aplusCache(useQueryClient(), scope);
}
