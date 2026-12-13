import type { ApiProductCardListQuery, ApiProductOnboardingSessionListQuery } from "../api/client";
import { QueryClient } from "@tanstack/react-query";
import { ApiHttpError } from "../api/http";
import type { DraftScope } from "./draft-scope";

export const queryKeys = {
  canvases: (scope: DraftScope) => ["canvases", scope] as const,
  canvas: (scope: DraftScope, id: string) => ["canvas", scope, id] as const,
  reverse: (scope: DraftScope, id: string) => ["reverse", scope, id] as const,
  editor: (scope: DraftScope, taskId: string, versionId: string) => ["editor", scope, taskId, versionId] as const,
  history: (scope: DraftScope, origin: string) => ["history", scope, origin] as const,
  historyPages: (scope: DraftScope, origin: string, keyword: string) => [...queryKeys.history(scope, origin), "pages", keyword] as const,
  latestSuite: (scope: DraftScope) => [...queryKeys.history(scope, "suite_studio"), "latest"] as const,
  suite: (scope: DraftScope, id?: string) => ["suite", scope, id] as const,
  listings: (scope: DraftScope, suiteId: string) => ["listing", scope, suiteId] as const,
  listing: (scope: DraftScope, suiteId: string, jobId?: string) => [...queryKeys.listings(scope, suiteId), jobId] as const,
  resultJob: (scope: DraftScope, suiteId: string, kind: string, id: string) => ["result-job", scope, suiteId, kind, id] as const,
  productLists: (scope: DraftScope) => ["products", scope, "list"] as const,
  productList: (scope: DraftScope, filters: ApiProductCardListQuery) => [...queryKeys.productLists(scope), filters] as const,
  product: (scope: DraftScope, id?: string) => ["products", scope, "detail", id] as const,
  onboardingLists: (scope: DraftScope) => ["onboarding", scope, "list"] as const,
  onboardingList: (scope: DraftScope, filters: ApiProductOnboardingSessionListQuery) => [...queryKeys.onboardingLists(scope), filters] as const,
  onboarding: (scope: DraftScope, id: string) => ["onboarding", scope, "session", id] as const,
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
