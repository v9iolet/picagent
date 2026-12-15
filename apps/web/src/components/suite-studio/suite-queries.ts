import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DraftScope } from "../../lib/draft-scope";
import { queryKeys } from "../../lib/query";
import { studioApi, type StudioState } from "./studio";

export function suiteInterval(state?: StudioState) {
  return state && (state.pipeline?.status === "running" || state.listingCopy?.status === "running" ||
    state.cards.some(card => card.visualAuditPending || card.taskStatus === "generating" || card.taskStatus === "refining")) ? 2500 : false;
}

export function useLatestSuite(scope: DraftScope, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.latestSuite(scope),
    enabled: scope !== "guest" && enabled,
    queryFn: async ({ signal }) => {
      const page = await studioApi.feed({ origin: "suite_studio", limit: 1, offset: 0 }, signal);
      const item = page.items[0];
      const status = item?.pipeline?.status;
      return status === "running" || status === "waiting_base_refine_decision" ||
        status === "waiting_human_input" || item?.listingCopy?.status === "running" ? item.suite.id : null;
    },
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
}

export function useSuiteState(scope: DraftScope, id?: string) {
  return useQuery({
    queryKey: queryKeys.suite(scope, id),
    enabled: !!id && scope !== "guest",
    queryFn: ({ signal }) => studioApi.state(id!, signal),
    retry: false,
    staleTime: 0,
    refetchInterval: query => suiteInterval(query.state.data),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !!suiteInterval(query.state.data),
  });
}

export function useSuiteCache(scope: DraftScope) {
  const client = useQueryClient();
  const history = () => client.invalidateQueries({ queryKey: queryKeys.history(scope, "suite_studio"), refetchType: "none" });
  const invalidate = (id: string) => client.invalidateQueries({ queryKey: queryKeys.suite(scope, id), refetchType: "none" });
  return {
    history, invalidate,
    async refresh(id: string) {
      const queryKey = queryKeys.suite(scope, id);
      await client.cancelQueries({ queryKey });
      await Promise.all([history(), client.invalidateQueries({ queryKey })]);
    },
    remove(id: string) {
      client.removeQueries({ queryKey: queryKeys.suite(scope, id) });
      client.removeQueries({ queryKey: queryKeys.listings(scope, id) });
      void history();
    },
  };
}
