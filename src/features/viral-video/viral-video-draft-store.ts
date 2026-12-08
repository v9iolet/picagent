import { createIdempotencyKey } from "../../api/http";
import { createIdbBlobStore, createWebStorageStore } from "../../lib/draft-storage";
import type { CreatorMarket, CreatorView } from "../../../shared/viral-video-creators";
import type { HookView } from "../../../shared/viral-video-hooks";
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

const storage = createWebStorageStore<Draft>({
  storage: "sessionStorage",
  key: "picagent:viral-video:v1",
  decode(raw) {
    const saved = raw as Partial<Draft> | null;
    return saved && Array.isArray(saved.images) && saved.viralTypes ? { ...freshDraft(), ...saved } : null;
  },
});
let snapshot: Draft | null = null;
const listeners = new Set<() => void>();
export function subscribeDraft(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const readDraft = () => (snapshot ??= storage.read() ?? freshDraft());
export function saveDraft(value: Draft) {
  snapshot = value;
  storage.write(value);
  listeners.forEach((listener) => listener());
}
export function clearDraftSuiteId(suiteId: string) {
  const current = readDraft();
  if (current.suiteId === suiteId) {
    saveDraft({ ...current, suiteId: undefined });
  }
}
const persistent = createIdbBlobStore({ dbName: "picagent-viral-originals", storeName: "images" });
const memory = new Map<string, Blob>();
export const originals = {
  async putBlobs(blobs: Map<string, Blob>) {
    for (const [id, blob] of blobs) memory.set(id, blob);
    await persistent.putBlobs(blobs);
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
export function clearDraft() {
  const previous = readDraft();
  const prefix = previous.imageGroup + "/";
  memory.clear();
  saveDraft(freshDraft());
  // Old drafts used bare UUIDs. New keys also let us clear interrupted uploads for this draft.
  for (const { id } of previous.images) {
    if (!id.startsWith(prefix)) void persistent.deleteBlob(id);
  }
  void persistent.clearBlobs(prefix);
}
