import type { CreatorProfile, CreatorMarket } from "@picagent/shared/viral-video-creators";

export interface CreatorRecord extends CreatorProfile {
  objectKey: string | null;
  thumbnailObjectKey: string | null;
  externalImageUrl: string | null;
}
export interface CreatorQuery {
  scope: "system" | "mine";
  market: CreatorMarket | null;
  afterId: string | null;
  afterTime: string | null;
  limit: number;
}
