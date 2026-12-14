import { createContext, useContext } from "react";
import type { DraftScope } from "../../lib/draft-scope";
import { createIdempotencyKey } from "../../api/http";
import { createWorkbenchStore } from "../../lib/workbench-store";
import { sanitizeSelectedProductCardSummary } from "../../components/product-card-picker/types";
import type { CreatorMarket, CreatorView } from "@picagent/shared/viral-video-creators";
import type { HookView } from "@picagent/shared/viral-video-hooks";
import type { SelectedProductCardSummary } from "../../components/product-card-picker/types";

export interface Draft {
  imageGroup: string;
  market: CreatorMarket;
  language: string;
  languageLocked: boolean;
  platformRatio: string;
  durationSeconds: number;
  resolution: string;
  needPostCopy: boolean;
  sellingPoints: string;
  undoText: string | null;
  card: SelectedProductCardSummary | null;
  creationMode: "viral_type" | "custom_script";
  viralTypes: Record<string, number>;
  customScript: string;
  customScriptCount: number;
  images: { id: string; filename: string }[];
  hook: HookView | null;
  creator: CreatorView | null;
  suiteId?: string;
}
export function freshDraft(): Draft {
  return {
    imageGroup: createIdempotencyKey(),
    market: "china",
    language: "zh-Hans",
    languageLocked: false,
    platformRatio: "douyin-9:16",
    durationSeconds: 10,
    resolution: "",
    needPostCopy: true,
    sellingPoints: "",
    undoText: null,
    card: null,
    creationMode: "viral_type",
    viralTypes: {},
    customScript: "",
    customScriptCount: 1,
    images: [],
    hook: null,
    creator: null,
  };
}

// Standalone offline mode can run without IndexedDB. Keep those files across SPA navigation only.
const offlineFiles = new Map<string, Blob>();

export function createVideoDraftStore(scope: DraftScope) {
  const store = createWorkbenchStore<Draft>(scope, "viral-video", freshDraft, {
    key: "v1",
    decode(raw) {
      const saved = raw as Partial<Draft> | null;
      if (!saved || !Array.isArray(saved.images) || !saved.viralTypes) return null;
      const draft = { ...freshDraft(), ...saved, card: sanitizeSelectedProductCardSummary(saved.card) };
      if (scope === "guest") {
        draft.card = draft.hook = null;
        draft.suiteId = undefined;
        if (draft.creator?.sourceKind !== "system_preset") draft.creator = null;
      }
      return draft;
    },
  });
  const defaults = freshDraft();
  const readDraft = store.getState;
  function patch(update: Partial<Draft>) {
    store.setState(update);
    const value = readDraft();
    if (scope !== "guest") return void store.save();
    const normalized = {
      ...value, imageGroup: defaults.imageGroup, sellingPoints: value.sellingPoints.trim(),
      customScript: value.customScript.trim(),
      viralTypes: Object.fromEntries(Object.entries(value.viralTypes).filter(([, count]) => count > 0)),
    };
    if (JSON.stringify(normalized) === JSON.stringify(defaults)) store.draft!.remove();
    else store.save();
  }
  // Navigation can unmount this store before a submit or delete finishes.
  // Only change the persisted pointer if the same draft still owns it.
  function rememberSubmittedBatch(submitted: Draft, suiteId: string) {
    const saved = store.draft!.read();
    if (saved && JSON.stringify(saved) === JSON.stringify(submitted)) {
      store.draft!.write({ ...saved, suiteId });
    }
  }
  function clearDraftSuiteId(suiteId: string) {
    if (readDraft().suiteId === suiteId) store.setState({ suiteId: undefined });
    const saved = store.draft!.read();
    if (saved?.suiteId === suiteId) store.draft!.write({ ...saved, suiteId: undefined });
  }
  const persistent = store.draft!.attachments;
  const originals = {
    async putBlobs(blobs: Map<string, Blob>) {
      if (await persistent.putBlobs(blobs)) return;
      if (scope !== "offline") throw new Error("本地原图保存失败，请重试");
      for (const [id, blob] of blobs) offlineFiles.set(id, blob);
    },
    async getBlob(id: string) {
      return (scope === "offline" && offlineFiles.get(id)) || persistent.getBlob(id);
    },
    async getBlobs(ids: string[]) {
      const result = await persistent.getBlobs(ids);
      if (scope === "offline") for (const id of ids) {
        const cached = offlineFiles.get(id);
        if (cached) result.set(id, cached);
      }
      return result;
    },
    async deleteBlob(id: string) {
      if (scope === "offline") offlineFiles.delete(id);
      await persistent.deleteBlob(id);
    },
  };
  function clearDraft() {
    const previous = readDraft();
    const prefix = previous.imageGroup + "/";
    store.reset();
    if (scope === "offline") offlineFiles.clear();
    // Old drafts used bare UUIDs. New keys also let us clear interrupted uploads for this draft.
    for (const { id } of previous.images) {
      if (!id.startsWith(prefix)) void persistent.deleteBlob(id);
    }
    void persistent.clearBlobs(prefix);
  }
  return { store, patch, readDraft, rememberSubmittedBatch, clearDraftSuiteId, originals, clearDraft };
}
export type VideoDraftStore = ReturnType<typeof createVideoDraftStore>;
export const VideoDraftContext = createContext<VideoDraftStore | null>(null);
export function useVideoDraftStore() {
  const store = useContext(VideoDraftContext);
  if (!store) throw new Error("缺少视频草稿上下文");
  return store;
}
