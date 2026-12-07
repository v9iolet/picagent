import type { ViralVideoForm } from "../../shared/viral-video";
import { getJson, postGeneration, postJson } from "./http";

export interface ViralBatchState {
  suiteId: string;
  name: string;
  run: { status: string; currentPhase: string; errorMessage?: string };
  completedCount: number;
  totalCount: number;
}

export interface ProductOriginal {
  filename: string;
  dataUrl: string;
}
export const viralVideoApi = {
  health: (signal: AbortSignal) => getJson<{ publicMediaStorageEnabled: boolean }>("/api/health", { signal }),
  state: (id: string, signal: AbortSignal) =>
    getJson<ViralBatchState>("/api/viral-video/" + encodeURIComponent(id), { signal }),
  start: (
    input: ViralVideoForm & { images: ProductOriginal[]; needPostCopy: boolean; hookId?: string; creatorId?: string },
    key: string,
  ) => postGeneration<ViralBatchState>("/api/viral-video", input, key),
  aiWrite: (input: {
    productCardId: string;
    draftText: string;
    market: string;
    language: string;
    platformRatio: string;
    images: ProductOriginal[];
  }) => postJson<{ suggestion: string; truncated: boolean }>("/api/viral-video/ai-write", input),
};
