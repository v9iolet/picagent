import { createStore } from "zustand/vanilla";
import { scopedBlobs, scopedStorage, type DraftScope } from "./draft-scope";
import { createWebStorageStore } from "./draft-storage";

// One registry per session. Remounting a page reuses its previews and pending saves.
export function createDraftStores(scope: DraftScope) {
  const stores = createStore<Record<string, unknown>>(() => ({}));
  return {
    scope,
    getOrCreate<T>(area: string, create: () => T): T {
      if (!Object.prototype.hasOwnProperty.call(stores.getState(), area)) {
        stores.setState({ [area]: create() });
      }
      return stores.getState()[area] as T;
    },
    reset: () => stores.setState({}, true),
  };
}

function isMetadata(value: unknown): boolean {
  if (typeof value === "string") return !/^data:[^,]*;base64,/i.test(value);
  if (!value || typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every(isMetadata);
  return Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(isMetadata);
}

// The key matches claimGuestDraft's area prefix. Persist only a domain's decoded
// metadata, with attachment keys pointing into the same IndexedDB partition.
export function createDraftPersistence<T>(scope: DraftScope, area: string, key: string, decode: (raw: unknown) => T | null) {
  const metadata = createWebStorageStore({ storage: scopedStorage(scope), key: `picagent:${area}:${key}`, decode });
  return {
    ...metadata,
    write: (value: T) => isMetadata(value) && metadata.write(value),
    attachments: scopedBlobs(scope, area),
  };
}

// Use useStore(store, selector) in React. Explicit saves let the feature finish
// persisting attachments before committing their references.
export function createWorkbenchStore<T extends object>(
  scope: DraftScope, area: string, initial: () => T,
  persistence?: { key: string; decode: (raw: unknown) => T | null },
) {
  const draft = persistence && createDraftPersistence(scope, area, persistence.key, persistence.decode);
  const store = createStore<T>(() => draft?.read() ?? initial());
  return Object.assign(store, {
    scope,
    draft,
    save: () => draft?.write(store.getState()) ?? false,
    reset() {
      store.setState(initial(), true);
      return draft?.remove() ?? true;
    },
  });
}
