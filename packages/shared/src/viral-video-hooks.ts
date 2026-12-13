import type { VIRAL_HOOK_CATEGORIES } from "./viral-video.js";

export type HookCategory = keyof typeof VIRAL_HOOK_CATEGORIES;
export type HookFilter = HookCategory | "all";

export interface HookFields {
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
