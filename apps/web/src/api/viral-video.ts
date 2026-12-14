import type { ViralVideoForm } from "@picagent/shared/viral-video";
import { getJson, patchJson, postGeneration, postJson } from "./http";

export interface ViralVersion {
  id: string;
  versionNo: number;
  status: "pending" | "running" | "completed" | "failed";
  videoPrompt: string;
  videoUrl: string | null;
  promptTemplateSnapshot: { code?: string; versionNo?: number };
  aspectRatio?: string;
  modelId?: string;
  channelSnapshot?: { channelName?: string };
  submittedAt?: string;
  createdAt?: string;
  providerTaskId?: string | null;
  errorCode?: string | null;
  errorMessage?: string;
}

export interface ViralTask {
  id: string;
  ordinal: number;
  title: string;
  scriptType: string;
  storyboardSummary: string;
  currentVersionId: string | null;
  versions: ViralVersion[];
  postCopy: { title: string; description: string; hashtags: string[] } | null;
}
export const inFlight = (v: ViralVersion) => v.status === "pending" || v.status === "running";
export const currentVersion = (task: ViralTask) =>
  task.versions.find((v) => v.id === task.currentVersionId) ?? task.versions[task.versions.length - 1];
const batchPath = (id: string) => "/api/viral-video/" + encodeURIComponent(id);
const taskPath = (id: string, task: string) => batchPath(id) + "/tasks/" + encodeURIComponent(task);

export interface ViralBatchState {
  suiteId: string;
  name: string;
  run: { status: string; currentPhase: string; errorCode?: string; errorMessage?: string };
  suite: { createdAt: string };
  inputSnapshot: ViralVideoForm;
  productCardSnapshot: { name: string; revision: number } | null;
  hookSnapshot: { name: string } | null;
  creatorSnapshot: { id: string; name: string; externalImageUrl?: string } | null;
  tasks: ViralTask[];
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
  retryFailed: (id: string) => postJson<{ retriedCount: number; skippedUnknownCount: number; versions: ViralVersion[] }>(
    batchPath(id) + "/retry-failed", {},
  ),
  retryScript: (id: string) => postJson(batchPath(id) + "/retry-script", {}),
  sync: (id: string, task: string) => postJson(taskPath(id, task) + "/sync", {}),
  retry: (id: string, task: string) => postJson(taskPath(id, task) + "/retry", {}),
  regenerate: (id: string, task: string, videoPrompt: string) =>
    postJson(taskPath(id, task) + "/regenerate", { videoPrompt }),
  selectVersion: (id: string, task: string, versionId: string) =>
    patchJson(taskPath(id, task) + "/current-version", { versionId }),
  exportUrl: (id: string) => batchPath(id) + "/export.zip",
  start: (
    input: ViralVideoForm & {
      images: ProductOriginal[];
      needPostCopy: boolean;
      hookId?: string;
      creatorId?: string;
    },
    key: string,
  ) => postGeneration<ViralBatchState>("/api/viral-video", input, key),
  aiWrite: (input: {
    productCardId: string;
    draftText: string;
    market: string;
    language: string;
    platformRatio?: string;
    images: ProductOriginal[];
  }) => postJson<{ suggestion: string; truncated: boolean }>("/api/viral-video/ai-write", input),
};
