import { useOptionalAuth } from "./AuthContext";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ApiPlatformProfile } from "../api/types";
import { createConfigCache } from "./app-config-cache";

function createAppConfig() {
  const platforms = createConfigCache(async () => (await import("../api/suites")).suiteApi.listPlatforms());
  const modelSettings = createConfigCache(async () => (await import("../api/model-settings")).modelSettingsApi.get());
  return { platforms, modelSettings, refreshPlatforms: platforms.refresh, refreshModelSettings: modelSettings.refresh };
}

const AppConfigContext = createContext<ReturnType<typeof createAppConfig> | null>(null);

export function AppConfigProvider({ children }: { children: ReactNode }) {
  const [config] = useState(createAppConfig);
  return <AppConfigContext.Provider value={config}>{children}</AppConfigContext.Provider>;
}

export function useAppConfig() {
  const config = useContext(AppConfigContext);
  if (!config) throw new Error("useAppConfig requires AppConfigProvider");
  return config;
}

function useConfigSnapshot<T>(cache: ReturnType<typeof createConfigCache<T>>, enabled = true) {
  const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot);
  useEffect(() => { if (enabled) void cache.load(); }, [cache, enabled]);
  return snapshot;
}

const emptyPlatforms: ApiPlatformProfile[] = [];

export function usePlatforms() {
  const config = useAppConfig();
  const { data, loading, error } = useConfigSnapshot(config.platforms);
  return { platforms: data ?? emptyPlatforms, loading, error, refreshPlatforms: config.refreshPlatforms };
}

export function useModelSettings() {
  const auth = useOptionalAuth();
  const config = useAppConfig();
  const { data, loading, error } = useConfigSnapshot(config.modelSettings, !auth?.authEnabled || auth.authenticated);
  return { modelSettings: data, loading, error, refreshModelSettings: config.refreshModelSettings };
}

export function modelSettingsReadNotice(settings: ReturnType<typeof useModelSettings>) {
  if (settings.error) return "读取模型设置失败，请重试。";
  if (settings.loading || !settings.modelSettings) return "正在读取模型设置，请稍后再试。";
  return "";
}
