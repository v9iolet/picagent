import { QueryClient } from "@tanstack/react-query";
import { ApiHttpError } from "../api/http";
import type { DraftScope } from "./draft-scope";

export const queryKeys = {
  captcha: (id: string) => ["captcha", id] as const,
  users: (scope: DraftScope) => ["admin-users", scope] as const,
  templates: (scope: DraftScope) => ["templates", scope] as const,
  assets: (scope: DraftScope) => ["assets", scope] as const,
  config: (scope: DraftScope) => ["config", scope] as const,
  platforms: (scope: DraftScope) => [...queryKeys.config(scope), "platforms"] as const,
  modelSettings: (scope: DraftScope) => [...queryKeys.config(scope), "model-settings"] as const,
};

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        refetchIntervalInBackground: false,
        retry: (failures, error) => {
          if (error instanceof ApiHttpError && error.status >= 400 && error.status < 500) return false;
          return failures < 1;
        },
      },
    },
  });
}

export function switchQueryScope(client: QueryClient, previous: DraftScope, next: DraftScope) {
  if (previous !== next) client.clear();
}
