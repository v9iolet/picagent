import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiPlatformProfile } from "../api/types";
import { useOptionalAuth } from "./AuthContext";
import { draftScope } from "../lib/draft-scope";
import { createAppConfig } from "./app-config-cache";

const AppConfigContext = createContext<ReturnType<typeof createAppConfig> | null>(null);

export function AppConfigProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const scope = draftScope(useOptionalAuth());
  const config = useMemo(() => createAppConfig(client, scope), [client, scope]);
  return <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>;
}

export function useAppConfig() {
  const config = useContext(AppConfigContext);
  if (!config) throw new Error("useAppConfig requires AppConfigProvider");
  return config;
}

const emptyPlatforms: ApiPlatformProfile[] = [];

export function usePlatforms() {
  const config = useAppConfig();
  const { data, isFetching, error } = useQuery(config.platforms.options);
  return { platforms: data ?? emptyPlatforms, loading: isFetching, error, refreshPlatforms: config.refreshPlatforms };
}

export function useModelSettings() {
  const config = useAppConfig();
  const { data, isFetching, error } = useQuery(config.modelSettings.options);
  return { modelSettings: data ?? null, loading: isFetching, error, refreshModelSettings: config.refreshModelSettings };
}

export function modelSettingsReadNotice(settings: ReturnType<typeof useModelSettings>) {
  if (settings.error) return "读取模型设置失败，请重试。";
  if (settings.loading || !settings.modelSettings) return "正在读取模型设置，请稍后再试。";
  return "";
}
