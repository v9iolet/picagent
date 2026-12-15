import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { CreatorMarket } from "@picagent/shared/viral-video-creators";
import type { HookFilter, HookMetadataFilters, HookView } from "@picagent/shared/viral-video-hooks";
import { inFlight, viralVideoApi, type ViralBatchState } from "../../api/viral-video";
import { listCreators } from "../../api/viral-video-creators";
import { hookApi } from "../../api/viral-video-hooks";
import { useDraftScope } from "../../context/DraftBoundary";
import type { DraftScope } from "../../lib/draft-scope";

type Library = "system" | "mine";
export const videoKeys = {
  batch: (scope: DraftScope, id?: string) => ["viral-video", scope, "batch", id] as const,
  health: (scope: DraftScope) => ["viral-video", scope, "health"] as const,
  creators: (scope: DraftScope, library: Library) => ["viral-video", scope, "creators", library] as const,
  hooks: (scope: DraftScope) => ["viral-video", scope, "hooks"] as const,
};

export function videoInterval(batch?: ViralBatchState) {
  return batch && (batch.run.status === "running" || batch.tasks.some(task => task.versions.some(inFlight)))
    ? 3500 : false;
}

export function useVideoBatch(scope: DraftScope, id?: string) {
  return useQuery({
    queryKey: videoKeys.batch(scope, id),
    queryFn: ({ signal }) => viralVideoApi.state(id!, signal),
    enabled: scope !== "guest" && !!id,
    retry: false,
    staleTime: 0,
    refetchInterval: query => videoInterval(query.state.data),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !!videoInterval(query.state.data),
  });
}

export function useVideoHealth(scope: DraftScope) {
  return useQuery({
    queryKey: videoKeys.health(scope),
    queryFn: ({ signal }) => viralVideoApi.health(signal),
    enabled: scope !== "guest",
    retry: false,
  });
}

export function useCreators(library: Library, market?: CreatorMarket, enabled = true) {
  const scope = useDraftScope();
  const region = library === "system" ? market : undefined;
  return useQuery({
    queryKey: [...videoKeys.creators(scope, library), region],
    enabled: enabled && (library === "system" || scope !== "guest"),
    queryFn: ({ signal }) => listCreators(library, region, signal),
  });
}

export function useHookPages(category: HookFilter, filters: HookMetadataFilters, visible: boolean) {
  const scope = useDraftScope();
  return useInfiniteQuery({
    queryKey: [...videoKeys.hooks(scope), "pages", category, filters],
    enabled: visible && scope !== "guest",
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => hookApi.list(category, filters, pageParam, signal),
    getNextPageParam: page => page.nextCursor,
    staleTime: 0,
    retry: false,
  });
}

export function useHookChoices() {
  const scope = useDraftScope();
  return useQuery({
    queryKey: [...videoKeys.hooks(scope), "choices"],
    enabled: scope !== "guest",
    queryFn: async ({ signal }) => {
      const hooks: HookView[] = [];
      let cursor: string | undefined;
      do {
        const page = await hookApi.list("all", {}, cursor, signal);
        hooks.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && !signal.aborted);
      return hooks;
    },
  });
}
