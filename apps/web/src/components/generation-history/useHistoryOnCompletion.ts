import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useDraftScope } from "../../context/DraftBoundary";
import { queryKeys } from "../../lib/query";
import type { GenerationHistoryOrigin } from "./history-model";

// A drawer opened during polling may have cached the batch as still running.
export function useHistoryOnCompletion(origin: GenerationHistoryOrigin, suiteId: string | undefined, running: boolean) {
  const scope = useDraftScope();
  const client = useQueryClient();
  const pending = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!running && suiteId && pending.current === suiteId) {
      void client.invalidateQueries({ queryKey: queryKeys.history(scope, origin) });
    }
    pending.current = running ? suiteId : undefined;
  }, [client, scope, origin, suiteId, running]);
}
