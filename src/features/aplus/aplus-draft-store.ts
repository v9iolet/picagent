import { createWebStorageStore, type StorageLike } from "../../lib/draft-storage";
import type { AplusDraft, AplusStudioState } from "./aplus-studio";

const STORAGE_KEY = "picagent:aplus:workspace-v1";

interface AplusWorkspace {
  routeKey: string;
  suiteId: string | null;
  draft: AplusDraft;
}

export function createAplusWorkspace(storage: StorageLike) {
  let workspace: AplusWorkspace | null = null;
  let batch: AplusStudioState | null = null;

  const workspaceStorage = createWebStorageStore<AplusWorkspace>({
    storage,
    key: STORAGE_KEY,
    decode(raw) {
      const saved = raw as Partial<AplusWorkspace> | null;
      return typeof saved?.routeKey === "string" && saved.draft?.config && Array.isArray(saved.draft.images)
        ? saved as AplusWorkspace
        : null;
    },
  });

  function readAplusWorkspace(): AplusWorkspace | null {
    workspace ??= workspaceStorage.read();
    return workspace;
  }

  function saveAplusWorkspace(value: AplusWorkspace) {
    workspace = value;
    workspaceStorage.write(value);
  }

  function readAplusBatch(suiteId: string | undefined) {
    return batch?.suite.id === suiteId ? batch : null;
  }

  function saveAplusBatch(state: AplusStudioState | null) {
    batch = state;
  }

  function clearAplusWorkspace() {
    workspace = null;
    batch = null;
    workspaceStorage.remove();
  }
  return { readAplusWorkspace, saveAplusWorkspace, readAplusBatch, saveAplusBatch, clearAplusWorkspace };
}
