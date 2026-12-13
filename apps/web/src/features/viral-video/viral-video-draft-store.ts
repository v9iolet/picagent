import { createContext, useContext } from "react";
import { scopedStorage, scopedBlobs, type DraftScope } from "../../lib/draft-scope";
import { createIdempotencyKey } from "../../api/http";
import { createWebStorageStore } from "../../lib/draft-storage";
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

export function createVideoDraftStore(scope: DraftScope) {
  const storage = createWebStorageStore<Draft>({
    storage: scopedStorage(scope),
    key: "picagent:viral-video:v1",
    decode(raw) {
      const saved = raw as Partial<Draft> | null;
      return saved && Array.isArray(saved.images) && saved.viralTypes ? { ...freshDraft(), ...saved } : null;
    },
  });
  const defaults = freshDraft();
  let snapshot: Draft | null = null;
  const listeners = new Set<() => void>();
  function subscribeDraft(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
  const readDraft = () => (snapshot ??= storage.read() ?? freshDraft());
  function saveDraft(value: Draft) {
    snapshot = value;
    const normalized = {
      ...value, imageGroup: defaults.imageGroup, sellingPoints: value.sellingPoints.trim(),
      customScript: value.customScript.trim(),
      viralTypes: Object.fromEntries(Object.entries(value.viralTypes).filter(([, count]) => count > 0)),
    };
    if (scope === "guest" && JSON.stringify(normalized) === JSON.stringify(defaults)) storage.remove();
    else storage.write(value);
    listeners.forEach((listener) => listener());
  }
  function clearDraftSuiteId(suiteId: string) {
    const current = readDraft();
    if (current.suiteId === suiteId) {
      saveDraft({ ...current, suiteId: undefined });
    }
  }
  const persistent = scopedBlobs(scope, "viral-video");
  const memory = new Map<string, Blob>();
  const originals = {
    async putBlobs(blobs: Map<string, Blob>) {
      for (const [id, blob] of blobs) memory.set(id, blob);
      if (!await persistent.putBlobs(blobs) && scope !== "offline") throw new Error("本地原图保存失败，请重试");
    },
    async getBlob(id: string) {
      return memory.get(id) ?? (await persistent.getBlob(id));
    },
    async getBlobs(ids: string[]) {
      const result = await persistent.getBlobs(ids.filter((id) => !memory.has(id)));
      for (const id of ids) {
        const cached = memory.get(id);
        if (cached) result.set(id, cached);
      }
      return result;
    },
    async deleteBlob(id: string) {
      memory.delete(id);
      await persistent.deleteBlob(id);
    },
  };
  function clearDraft() {
    const previous = readDraft();
    const prefix = previous.imageGroup + "/";
    memory.clear();
    snapshot = freshDraft();
    storage.remove();
    listeners.forEach(listener => listener());
    // Old drafts used bare UUIDs. New keys also let us clear interrupted uploads for this draft.
    for (const { id } of previous.images) {
      if (!id.startsWith(prefix)) void persistent.deleteBlob(id);
    }
    void persistent.clearBlobs(prefix);
  }
  return { saveDraft, readDraft, subscribeDraft, clearDraftSuiteId, originals, clearDraft };
}
export type VideoDraftStore = ReturnType<typeof createVideoDraftStore>;
export const VideoDraftContext = createContext<VideoDraftStore | null>(null);
export function useVideoDraftStore() {
  const store = useContext(VideoDraftContext);
  if (!store) throw new Error("缺少视频草稿上下文");
  return store;
}
