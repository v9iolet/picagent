import { createIdbBlobStore, createWebStorageStore } from "../../lib/draft-storage";
import type { CreatorMarket, CreatorView } from "../../../shared/viral-video-creators";
import type { HookView } from "../../../shared/viral-video-hooks";
import type { SelectedProductCardSummary } from "../../components/product-card-picker/types";

export interface Draft {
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
export const originals = createIdbBlobStore({ dbName: "picagent-viral-originals", storeName: "images" });
