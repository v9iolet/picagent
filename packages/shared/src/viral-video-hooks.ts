import * as z from "zod";
import { VIRAL_TYPES, VIRAL_SHORT_DRAMA_TYPES, type VIRAL_HOOK_CATEGORIES } from "./viral-video.js";

export type HookCategory = keyof typeof VIRAL_HOOK_CATEGORIES;
export type HookFilter = HookCategory | "all";

const tag = z.string().trim().min(1).max(64).refine(value => !value.includes("\0"));
function tagList<T extends z.ZodType<string>>(item: T) {
  return z.array(item).max(32).transform(values => [...new Set(values)]);
}
const tags = tagList(tag);
const metadata = z.object({
  techniques: tags,
  productCategories: tags,
  requiredFeatures: tags,
  markets: tags,
  languages: tags,
  speechMode: z.enum(["none", "voiceover", "on_camera"]),
  aspectRatio: z.enum(["9:16", "1:1", "16:9"]),
  compatibleTypes: tagList(z.enum([...Object.keys(VIRAL_TYPES), ...Object.keys(VIRAL_SHORT_DRAMA_TYPES)])),
  revealAtMs: z.int().nonnegative().nullable(),
});
export type HookMetadata = z.infer<typeof metadata>;
export const hookMetadataPatchSchema = metadata.partial();
export const hookMetadataFiltersSchema = z.object({
  language: tag,
  productCategory: tag,
  speechMode: metadata.shape.speechMode,
  aspectRatio: metadata.shape.aspectRatio,
}).partial();
export type HookMetadataFilters = z.infer<typeof hookMetadataFiltersSchema>;

export function defaultHookMetadata(): HookMetadata {
  return {
    techniques: [], productCategories: [], requiredFeatures: [], markets: [], languages: [],
    speechMode: "none", aspectRatio: "9:16", compatibleTypes: [], revealAtMs: null,
  };
}

export interface HookFields extends HookMetadata {
  name: string;
  categoryCode: HookCategory;
  intro: string;
  videoSourceKind: "upload" | "external_url";
  videoObjectKey: string | null;
  coverObjectKey: string | null;
  externalVideoUrl: string | null;
  externalCoverUrl: string | null;
  durationSeconds: number;
  width: number | null;
  height: number | null;
  sortOrder: number;
}
export interface HookRecord extends HookFields {
  id: string;
  isBuiltin: boolean;
  createdAt: string;
}
export interface HookView extends HookRecord {
  videoPreviewUrl: string | null;
  coverPreviewUrl: string | null;
  canPassVideoReference: boolean;
}
export interface HookPage {
  items: HookView[];
  nextCursor: string | null;
  categories: Array<{ code: HookCategory; name: string; count: number }>;
}

export function formatHookDuration(seconds: number) {
  return `${Number(seconds.toFixed(1))}s`;
}
