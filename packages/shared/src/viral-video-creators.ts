import type { VIRAL_CREATOR_ATTRIBUTES, VIRAL_MARKETS } from "./viral-video.js";

export type CreatorMarket = keyof typeof VIRAL_MARKETS;
export type CreatorForm = {
  [K in keyof typeof VIRAL_CREATOR_ATTRIBUTES]: keyof (typeof VIRAL_CREATOR_ATTRIBUTES)[K]
} & { appearanceDetail?: string; market?: CreatorMarket };

export interface CreatorProfile {
  id: string;
  sourceKind: "system_preset" | "personal_upload" | "ai_generated";
  name: string;
  regionKeys: CreatorMarket[];
  profileSummary: string;
  formSnapshot: CreatorForm | null;
  createdAt: string;
  isBuiltin: boolean;
  sortOrder: number;
}

export interface CreatorView extends CreatorProfile {
  imageUrl: string;
  thumbnailUrl: string;
}

export interface CreatorPage {
  items: CreatorView[];
  nextCursor: string | null;
}
