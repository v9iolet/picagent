import { queryOptions } from "@tanstack/react-query";
import { canvasExcludedBatch } from "@picagent/shared/canvas-origin";
import { suiteApi, type ApiWorkbench } from "../../api/client";
import { queryKeys } from "../../lib/query";
import type { DraftScope } from "../../lib/draft-scope";

export function canvasInterval(workbench?: ApiWorkbench) {
  const studioManaged = Boolean(canvasExcludedBatch(workbench?.suite.origin));
  const ordinaryTaskRunning = workbench?.tasks.some(task => task.status === "generating");
  const editChildRunning = workbench?.imageEditChildren?.some(child => child.task.status === "generating");
  return !studioManaged && (ordinaryTaskRunning || editChildRunning) ? 1800 : false;
}

export function canvasQuery(scope: DraftScope, suiteId: string) {
  return queryOptions({
    queryKey: queryKeys.canvas(scope, suiteId),
    queryFn: ({ signal }) => suiteApi.getWorkbench(suiteId, signal),
    enabled: scope !== "guest" && !!suiteId,
    staleTime: 0,
    refetchInterval: query => canvasInterval(query.state.data),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: query => !!canvasInterval(query.state.data),
  });
}
