import { createWorkbenchStore } from "../../lib/workbench-store";
import type { OriginalPreview } from "../../hooks/usePendingOriginals";
import type { DraftScope } from "../../lib/draft-scope";
import { createTextStorageStore, createWebStorageStore, type StorageLike } from "../../lib/draft-storage";
import { readProductCardSnapshot } from "@picagent/shared/product-card";
import { SELLING_POINT_LAYOUTS, resolveSellingPointLayouts, resolveVisualStyle } from "@picagent/shared/selling-point-layouts";
import { isSuiteDomain } from "@picagent/shared/suite-domains";
import { textOverlayMode, SUITE_CATEGORY_GROUPS, type SuiteCategoryGroupCode } from "@picagent/shared/suite-categories";
import { sanitizeSelectedProductCardSummary } from "../product-card-picker/types";
import { initialConfig, type Config, type Counts } from "./studio";

export const LAST_SUITE_STORAGE_KEY = "picagent:suite-studio:last-suite-id";
export const SUITE_WORKSPACE_STORAGE_KEY = "picagent:suite-studio:workspace-v1";

export type { StorageLike } from "../../lib/draft-storage";

export interface SuiteWorkspaceSnapshot {
  activeSuiteId: string | null;
  config: Config;
  configSuiteId: string | null;
  hasLocalConfigEdits: boolean;
  clone: boolean;
}

interface PersistedWorkspacePayload {
  version: 1;
  activeSuiteId: string | null;
  config: Config;
  configSuiteId: string | null;
  hasLocalConfigEdits: boolean;
  clone: boolean;
}

const CATEGORY_KEYS = Object.keys(SUITE_CATEGORY_GROUPS) as SuiteCategoryGroupCode[];

export function cloneConfig(config: Config): Config {
  return {
    ...config,
    platformOverrides: { ...config.platformOverrides },
    counts: { ...config.counts },
    sellingPointLayouts: [...config.sellingPointLayouts],
    productCardSummary: config.productCardSummary
      ? {
          ...config.productCardSummary,
          ...(config.productCardSummary.sellingPoints
            ? { sellingPoints: [...config.productCardSummary.sellingPoints] }
            : {}),
        }
      : null,
    productCardSnapshot: config.productCardSnapshot
      ? {
          ...config.productCardSnapshot,
          ...(config.productCardSnapshot.sellingPoints
            ? { sellingPoints: [...config.productCardSnapshot.sellingPoints] }
            : {}),
        }
      : null,
  };
}

function sanitizeCounts(raw: unknown): Counts {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const counts: Counts = { ...initialConfig.counts };
  for (const key of CATEGORY_KEYS) {
    const value = source[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
      counts[key] = value;
    }
  }
  return counts;
}

export function sanitizeSuiteConfig(raw: unknown): Config {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return cloneConfig(initialConfig);
  }
  const data = raw as Record<string, unknown>;
  const mode: Config["mode"] = data.mode === "custom" ? "custom" : "smart";
  const counts = sanitizeCounts(data.counts);
  const productCardSnapshot = readProductCardSnapshot(data.productCardSnapshot);
  const rawCardId = typeof data.productCardId === "string" && data.productCardId.trim()
    ? data.productCardId.trim()
    : null;
  const rawSummary = rawCardId ? sanitizeSelectedProductCardSummary(data.productCardSummary) : null;
  const productCardSummary = rawSummary && rawSummary.cardId === rawCardId ? rawSummary : null;

  return {
    platform: typeof data.platform === "string" ? data.platform : initialConfig.platform,
    targetMarket:
      typeof data.targetMarket === "string" && data.targetMarket.trim()
        ? data.targetMarket
        : initialConfig.targetMarket,
    outputLanguage:
      typeof data.outputLanguage === "string" && data.outputLanguage.trim()
        ? data.outputLanguage
        : initialConfig.outputLanguage,
    aspectRatio:
      typeof data.aspectRatio === "string" && data.aspectRatio.trim()
        ? data.aspectRatio
        : initialConfig.aspectRatio,
    size: typeof data.size === "string" && data.size.trim() ? data.size : initialConfig.size,
    sellingPoints: typeof data.sellingPoints === "string" ? data.sellingPoints : initialConfig.sellingPoints,
    mode,
    counts,
    textOverlayMode: textOverlayMode(data.textOverlayMode),
    productDomain: isSuiteDomain(data.productDomain) ? data.productDomain : "auto",
    platformOverrides: Object.fromEntries(Object.entries(data.platformOverrides ?? {})
      .filter(([key, value]) => key === "targetMarket" || key === "outputLanguage"
        ? value === true
        : CATEGORY_KEYS.includes(key as SuiteCategoryGroupCode) && Number.isInteger(value) && value >= 0 && value <= 10)),
    visualStyle: resolveVisualStyle(data.visualStyle).id,
    sellingPointLayouts:
      mode === "smart"
        ? []
        : resolveSellingPointLayouts(data.sellingPointLayouts, SELLING_POINT_LAYOUTS.length).map(({ id }) => id),
    visualQc: data.visualQc === true,
    listingCopy: typeof data.listingCopy === "boolean" ? data.listingCopy : initialConfig.listingCopy,
    productCardId: rawCardId,
    productCardSummary,
    productCardSnapshot,
  };
}

export function isConfigDirty(config: Config, defaultPlatform = ""): boolean {
  if (config.platform && config.platform !== defaultPlatform) return true;
  if (config.targetMarket !== initialConfig.targetMarket) return true;
  if (config.outputLanguage !== initialConfig.outputLanguage) return true;
  if (config.aspectRatio !== initialConfig.aspectRatio) return true;
  if (config.size !== initialConfig.size) return true;
  if (config.sellingPoints !== initialConfig.sellingPoints) return true;
  if (config.mode !== initialConfig.mode) return true;
  if (Object.keys(config.platformOverrides).length || config.textOverlayMode !== "standard" || config.productDomain !== "auto") return true;
  if (config.visualStyle !== initialConfig.visualStyle) return true;
  if (config.sellingPointLayouts.length > 0) return true;
  if (config.listingCopy !== initialConfig.listingCopy || config.visualQc !== initialConfig.visualQc) return true;
  if (config.productCardId) return true;
  for (const key of CATEGORY_KEYS) {
    if (config.counts[key] !== initialConfig.counts[key]) return true;
  }
  return false;
}

function emptySnapshot(): SuiteWorkspaceSnapshot {
  return {
    activeSuiteId: null,
    config: cloneConfig(initialConfig),
    configSuiteId: null,
    hasLocalConfigEdits: false,
    clone: false,
  };
}

function cloneSnapshot(snapshot: SuiteWorkspaceSnapshot): SuiteWorkspaceSnapshot {
  return {
    activeSuiteId: snapshot.activeSuiteId,
    config: cloneConfig(snapshot.config),
    configSuiteId: snapshot.configSuiteId,
    hasLocalConfigEdits: snapshot.hasLocalConfigEdits,
    clone: snapshot.clone,
  };
}

function readNormalizedId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function decodeWorkspace(raw: unknown): PersistedWorkspacePayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  return {
    version: 1,
    activeSuiteId: readNormalizedId(data.activeSuiteId),
    configSuiteId: readNormalizedId(data.configSuiteId),
    config: sanitizeSuiteConfig(data.config),
    hasLocalConfigEdits: Boolean(data.hasLocalConfigEdits),
    clone: Boolean(data.clone),
  };
}

interface HistoricalSelection {
  excluded: string[];
  supplements: (OriginalPreview & { file: File })[];
}

export interface SuiteWorkspaceStore {
  store: ReturnType<typeof createWorkbenchStore<SuiteWorkspaceSnapshot>>;
  getSnapshot(): SuiteWorkspaceSnapshot;
  setActiveSuite(
    suiteId: string | null,
    options?: { clone?: boolean; resetLocalConfig?: boolean },
  ): SuiteWorkspaceSnapshot;
  updateConfig(
    config: Config,
    options?: { suiteId?: string | null; markDirty?: boolean; clone?: boolean },
  ): SuiteWorkspaceSnapshot;
  hydrateFromServer(suiteId: string, config: Config, clone: boolean): SuiteWorkspaceSnapshot;
  selection: ReturnType<typeof createWorkbenchStore<HistoricalSelection>>;
  clear(): SuiteWorkspaceSnapshot;
}

export function createSuiteWorkspaceStore(storage: StorageLike | null, scope: DraftScope = "offline"): SuiteWorkspaceStore {
  const lastSuite = createTextStorageStore({ storage, key: LAST_SUITE_STORAGE_KEY });
  const workspace = createWebStorageStore({ storage, key: SUITE_WORKSPACE_STORAGE_KEY, version: 1, decode: decodeWorkspace });

  function loadSnapshot(lastSuiteId: string | null): SuiteWorkspaceSnapshot {
    const saved = workspace.read();
    // An externally cleared or changed last-suite ID takes precedence over the workspace.
    if (!saved || saved.activeSuiteId !== lastSuiteId) {
      return { ...emptySnapshot(), activeSuiteId: lastSuiteId };
    }
    return {
      activeSuiteId: lastSuiteId,
      config: saved.config,
      configSuiteId: lastSuiteId ? saved.configSuiteId : null,
      hasLocalConfigEdits: saved.hasLocalConfigEdits,
      clone: Boolean(lastSuiteId && saved.clone),
    };
  }

  let lastPersistedId = readNormalizedId(lastSuite.read());
  const store = createWorkbenchStore(scope, "suite-studio", () => loadSnapshot(lastPersistedId));
  // Exclusions and temporary files must always be discarded together.
  const selection = createWorkbenchStore<HistoricalSelection>(scope, "suite-studio", () => ({ excluded: [], supplements: [] }));
  selection.subscribe((next, previous) => {
    for (const image of previous.supplements) {
      if (!next.supplements.includes(image)) URL.revokeObjectURL(image.thumbnailPreviewUrl);
    }
  });

  function persist(next: SuiteWorkspaceSnapshot) {
    const snapshot = cloneSnapshot(next);
    if (store.getState().activeSuiteId !== snapshot.activeSuiteId) selection.reset();
    store.setState(snapshot, true);
    const savedId = snapshot.activeSuiteId ? lastSuite.write(snapshot.activeSuiteId) : lastSuite.remove();
    if (savedId) lastPersistedId = snapshot.activeSuiteId;

    const hasAnythingToPersist =
      snapshot.activeSuiteId !== null ||
      snapshot.hasLocalConfigEdits ||
      snapshot.clone ||
      isConfigDirty(snapshot.config);

    if (!hasAnythingToPersist) {
      workspace.remove();
      return;
    }

    const payload: PersistedWorkspacePayload = {
      version: 1,
      activeSuiteId: snapshot.activeSuiteId,
      config: snapshot.config,
      configSuiteId: snapshot.configSuiteId,
      hasLocalConfigEdits: snapshot.hasLocalConfigEdits,
      clone: snapshot.clone,
    };
    workspace.write(payload);
  }

  return {
    store, selection,
    getSnapshot() {
      // Reconcile if LAST_SUITE_STORAGE_KEY was externally mutated or cleared in the same tab.
      const stored = lastSuite.readResult();
      const externalLastId = readNormalizedId(stored.value);
      if (stored.status !== "unreadable" && externalLastId !== lastPersistedId) {
        lastPersistedId = externalLastId;
        const snapshot = loadSnapshot(externalLastId);
        store.setState(snapshot, true);
        selection.reset();
      }
      return cloneSnapshot(store.getState());
    },

    setActiveSuite(suiteId, options = {}) {
      const snapshot = store.getState();
      const normalized = readNormalizedId(suiteId);
      const switchingSuite = normalized !== snapshot.activeSuiteId;

      const next: SuiteWorkspaceSnapshot = {
        ...snapshot,
        activeSuiteId: normalized,
        clone:
          options.clone !== undefined
            ? Boolean(normalized && options.clone)
            : normalized
              ? switchingSuite
                ? false
                : snapshot.clone
              : false,
      };

      if (options.resetLocalConfig) {
        next.config = cloneConfig(initialConfig);
        next.configSuiteId = normalized;
        next.hasLocalConfigEdits = false;
      } else if (normalized && snapshot.configSuiteId === null && snapshot.hasLocalConfigEdits) {
        // Carry pre-upload draft config forward onto the newly created draft suiteId.
        next.configSuiteId = normalized;
      } else if (switchingSuite) {
        if (next.configSuiteId !== normalized) {
          next.config = cloneConfig(initialConfig);
          next.configSuiteId = normalized;
          next.hasLocalConfigEdits = false;
        }
      }

      persist(next);
      return cloneSnapshot(store.getState());
    },

    updateConfig(config, options = {}) {
      const snapshot = store.getState();
      const sanitized = sanitizeSuiteConfig(config);
      const nextSuiteId =
        options.suiteId !== undefined ? readNormalizedId(options.suiteId) : snapshot.activeSuiteId;
      const markDirty = options.markDirty ?? true;
      const next: SuiteWorkspaceSnapshot = {
        activeSuiteId: nextSuiteId,
        config: sanitized,
        configSuiteId: nextSuiteId,
        hasLocalConfigEdits: markDirty ? true : snapshot.hasLocalConfigEdits,
        clone:
          options.clone !== undefined
            ? Boolean(nextSuiteId && options.clone)
            : nextSuiteId
              ? snapshot.clone
              : false,
      };
      persist(next);
      return cloneSnapshot(store.getState());
    },

    hydrateFromServer(suiteId, config, clone) {
      const normalized = readNormalizedId(suiteId);
      if (!normalized) return cloneSnapshot(store.getState());
      const next: SuiteWorkspaceSnapshot = {
        activeSuiteId: normalized,
        config: sanitizeSuiteConfig(config),
        configSuiteId: normalized,
        hasLocalConfigEdits: false,
        clone: Boolean(clone),
      };
      persist(next);
      return cloneSnapshot(store.getState());
    },

    clear() {
      selection.reset();
      store.setState(emptySnapshot(), true);
      if (lastSuite.remove()) lastPersistedId = null;
      workspace.remove();
      return cloneSnapshot(store.getState());
    },
  };
}
