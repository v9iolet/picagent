import { suitePlatformDefaults, SUITE_MARKET_LANGUAGES } from "@picagent/shared/platform-main-background";
import type { ProductDomain } from "@picagent/shared/suite-domains";
import type { SuiteAiWriteInput } from "@picagent/shared/creation-schemas";
import type { VisualQcSummary } from "@picagent/shared/visual-qc";
import type { ListingConfig } from "@picagent/shared/listing-config";
import { readProductCardSnapshot, type ProductCardSnapshot } from "@picagent/shared/product-card";
import {
  postJson, postGeneration, createGenerationActions, fetchApiResponse,
  type ApiImage,
  type ApiListingSummary,
  type ApiPlanSnapshot,
  type ApiSuite,
  type ApiTaskStatus,
} from "../../api/client";
import { SUPPORTED_OUTPUT_LANGUAGES, type ResolvedDeliverySlot } from "@picagent/shared/workbench-delivery";
import { defaultImageOptions, resolveModelSpec, type ModelSettingsView } from "@picagent/shared/model-settings";
import {
  SMART_SUITE_STRUCTURE_PRESET, SUITE_IMAGE_LIMITS,
  SUITE_CATEGORY_GROUPS,
  type SuiteCategoryGroupCode, type TextOverlayMode,
} from "@picagent/shared/suite-categories";
import { SELLING_POINT_LAYOUTS, resolveSellingPointLayouts, resolveVisualStyle } from "@picagent/shared/selling-point-layouts";
import {
  buildFeedUrl,
  type GenerationHistoryFeedPage,
  type GenerationHistoryOrigin,
} from "../generation-history/history-model";
import {
  toSelectedProductCardSummary,
  type SelectedProductCardSummary,
} from "../product-card-picker/types";

export type Counts = Record<SuiteCategoryGroupCode, number>;
export type Config = ListingConfig & {
  aspectRatio: string;
  size: string;
  mode: "smart" | "custom";
  counts: Counts;
  platformOverrides: Partial<Counts> & { outputLanguage?: true; targetMarket?: true };
  productDomain: ProductDomain;
  textOverlayMode: TextOverlayMode;
  visualStyle: string;
  sellingPointLayouts: string[];
  listingCopy: boolean;
  visualQc: boolean;
  productCardId: string | null;
  productCardSummary: SelectedProductCardSummary | null;
  productCardSnapshot: ProductCardSnapshot | null;
}
export const initialConfig: Config = {
  platform: "",
  targetMarket: "美国",
  outputLanguage: SUPPORTED_OUTPUT_LANGUAGES[0].value,
  aspectRatio: "1:1",
  size: "1K",
  sellingPoints: "",
  mode: "smart",
  counts: {
    main: SUITE_CATEGORY_GROUPS.main.defaultCount,
    selling_points: SUITE_CATEGORY_GROUPS.selling_points.defaultCount,
    lifestyle: SUITE_CATEGORY_GROUPS.lifestyle.defaultCount,
    other: SUITE_CATEGORY_GROUPS.other.defaultCount,
  },
  platformOverrides: {},
  productDomain: "auto",
  textOverlayMode: "standard",
  visualStyle: "auto",
  sellingPointLayouts: [],
  listingCopy: false,
  visualQc: false,
  productCardId: null,
  productCardSummary: null,
  productCardSnapshot: null,
};
export function updateSuiteConfig(config: Config, patch: Partial<Config>, displayedCounts = config.counts): Config {
  const locks = { ...config.platformOverrides };
  if (patch.targetMarket !== undefined) locks.targetMarket = true;
  if (patch.outputLanguage !== undefined) locks.outputLanguage = true;
  const counts = { ...(patch.counts ?? config.counts) };
  const next = { ...config, ...patch, counts, platformOverrides: locks };
  const keys = Object.keys(SUITE_CATEGORY_GROUPS) as SuiteCategoryGroupCode[];
  if (patch.counts) {
    // Compare with what the user saw, without treating an implicit platform as a guest edit.
    for (const key of keys) if (counts[key] !== displayedCounts[key]) locks[key] = counts[key];
  }
  const defaults = patch.platform && suitePlatformDefaults(patch.platform);
  if (defaults) {
    if (!locks.targetMarket) next.targetMarket = defaults.targetMarket;
    if (!locks.outputLanguage) next.outputLanguage = defaults.outputLanguage;
    // Keep an explicit zero for the next flexible platform even while white is mandatory.
    for (const key of keys) counts[key] = locks[key] ?? defaults.defaultCounts[key];
    if (defaults.defaultCounts.main && !counts.main) counts.main = 1;
    // An increased default for optional views must not push manual selections over the limit.
    const exact = counts.selling_points + counts.lifestyle;
    if (locks.other === undefined) {
      counts.other = Math.min(counts.other, SUITE_IMAGE_LIMITS.detail.max - exact, SUITE_IMAGE_LIMITS.total.max - exact - counts.main);
    }
    if (!Object.values(counts).some(Boolean)) counts.main = 1;
  }
  if (locks.targetMarket && !locks.outputLanguage && Object.prototype.hasOwnProperty.call(SUITE_MARKET_LANGUAGES, next.targetMarket)) {
    next.outputLanguage = SUITE_MARKET_LANGUAGES[next.targetMarket];
  }
  return next;
}

export function totalImages(c: Config) {
  return c.mode === "smart"
    ? SMART_SUITE_STRUCTURE_PRESET.main_image_count + SMART_SUITE_STRUCTURE_PRESET.detail_image_count_max
    : Object.values(c.counts).reduce((a, b) => a + b, 0);
}
export function currentImageOptions(settings: ModelSettingsView) {
  const pref = settings.preferences.image;
  const model = settings.channels
    .find((c) => c.id === pref?.channelId)
    ?.models.find((m) => m.id === pref?.modelId && m.capability === "image");
  return model ? resolveModelSpec(model.id, "image", model.protocol).imageOptions : defaultImageOptions("");
}
export interface Pipeline {
  status:
    | "running"
    | "completed"
    | "failed"
    | "partial_failed"
    | "waiting_base_refine_decision"
    | "waiting_human_input";
  currentPhase: string;
  config: Partial<Config> & { refineBaseImages?: boolean; excludedCategories?: string[] };
  errorCode: string | null;
  errorMessage: string | null;
}
export interface StudioState {
  suite: ApiSuite;
  pipeline: Pipeline | null;
  listingCopy: ApiListingSummary | null;
  inputImages: ApiImage[];
  cards: Array<ResolvedDeliverySlot & {
    originKind?: string;
    categoryCode?: string;
    failedAttemptId?: string | null;
    canAudit?: boolean;
    visualAuditPending?: boolean;
    layeredDesign?: import("@picagent/shared/creation-schemas").TaskRecompositeText | null;
    sellingPointLayoutId?: string;
    sellingPointLayoutName?: string;
    sellingPointLayoutVersion?: number;
    visualQc?: VisualQcSummary | null; taskStatus?: ApiTaskStatus; errorCode: string | null; errorMessage: string | null }>;
  planning: {
    categoryProgress?: { total: number; completed: number; failed: number; activeCategories: string[] };
    snapshot: ApiPlanSnapshot | null;
    notGeneratedReasons: { category: string; reasons: string[] }[];
  };
  progress: { total: number; completed: number; percent: number };
}
const path = (id: string) => `/api/suites/${encodeURIComponent(id)}`;
const submitGeneration = createGenerationActions();
async function json<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  if (body) return submitGeneration(url, body, (key) => postGeneration<T>(url, body, key));
  const response = await fetchApiResponse(url, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? `请求失败 (${response.status})`);
  return data.data;
}
export const studioApi = {
  aiWrite: (input: SuiteAiWriteInput) => postJson<{ suggestion: string }>("/api/suites/ai-write", input),
  state: (id: string, signal?: AbortSignal) => json<StudioState>(`${path(id)}/studio-state`, undefined, signal),
  feed: (params: {
    origin?: GenerationHistoryOrigin;
    keyword?: string;
    limit?: number;
    offset?: number;
  } = {}, signal?: AbortSignal) =>
    json<GenerationHistoryFeedPage>(
      buildFeedUrl({
        origin: params.origin ?? "suite_studio",
        keyword: params.keyword,
        limit: params.limit ?? 10,
        offset: params.offset ?? 0,
      }), undefined, signal,
    ),
  start: (
    source: { suiteId: string } | { cloneFrom: { suiteId: string; imageIds: string[] } },
    config: Config,
  ) => {
    const {
      productCardSummary: _ignoredSummary,
      productCardSnapshot: _ignoredSnapshot,
      productCardId,
      ...rest
    } = config;
    const payloadConfig = productCardId ? { ...rest, productCardId } : rest;
    return json<{ suiteId: string; pipeline: Pipeline }>("/api/suites/one-click-generate", {
      ...source,
      config: payloadConfig,
    });
  },
  resume: (id: string, action: string, fields?: object) =>
    json(`${path(id)}/one-click-generate/resume`, { action, ...fields }),
  exportUrl: (id: string, ids: string[], preset = "original", stitchDetail = false) =>
    `${path(id)}/delivery/export?${new URLSearchParams({ taskIds: ids.join(","), preset, stitchDetail: String(stitchDetail) })}`,
};
export function fromRun(run: Pipeline | null): Config {
  const {
    refineBaseImages,
    excludedCategories: _excludedCategories,
    productCardSummary: _ignoredSummary,
    productCardSnapshot: rawSnapshot,
    productCardId: rawProductCardId,
    ...config
  } = run?.config ?? {};
  const counts = { ...initialConfig.counts, ...config.counts };
  const productCardSnapshot = readProductCardSnapshot(rawSnapshot);
  const productCardId =
    typeof rawProductCardId === "string" && rawProductCardId.trim()
      ? rawProductCardId.trim()
      : (productCardSnapshot?.cardId ?? null);
  const productCardSummary = productCardSnapshot
    ? toSelectedProductCardSummary(productCardSnapshot)
    : null;
  return {
    ...initialConfig,
    ...config,
    visualQc: config.visualQc === true,
    counts,
    visualStyle: resolveVisualStyle(config.visualStyle).id,
    sellingPointLayouts: config.mode === "smart"
      ? []
      : resolveSellingPointLayouts(config.sellingPointLayouts, SELLING_POINT_LAYOUTS.length).map(({ id }) => id),
    productCardId,
    productCardSummary,
    productCardSnapshot,
  };
}
export async function download(url: string, name: string) {
  const res = await fetchApiResponse(url);
  if (!res.ok) throw new Error(`下载失败 (${res.status})`);
  const blob = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = blob;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(blob), 1000);
}
export const message = (e: unknown) => (e instanceof Error ? e.message : "操作失败，请重试");
