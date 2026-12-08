import { createIdempotencyKey } from "../api/http";
import { createIdbBlobStore, type KeepBlobKeysInput, type StorageLike } from "./draft-storage";

export type DraftScope = "guest" | "offline" | `user:${string}`;
export function draftScope(auth: { authEnabled: boolean; user: { id: string } | null } | null): DraftScope {
  return !auth?.authEnabled ? "offline" : auth.user ? `user:${auth.user.id}` : "guest";
}

export function scopedStorage(scope: DraftScope): StorageLike {
  return {
    getItem: key => localStorage.getItem(key + ":" + scope),
    setItem: (key, value) => localStorage.setItem(key + ":" + scope, value),
    removeItem: key => localStorage.removeItem(key + ":" + scope),
  };
}

const blobs = createIdbBlobStore({ dbName: "picagent-drafts", storeName: "blobs" });
export function scopedBlobs(scope: DraftScope, area: string) {
  const prefix = scope + "/" + area + "/";
  async function getBlobs(keys: readonly string[]) {
    const result = await blobs.getBlobs(keys.map(key => prefix + key));
    return new Map([...result].map(([key, value]) => [key.slice(prefix.length), value]));
  }
  return {
    getBlobs,
    getBlob: (key: string) => blobs.getBlob(prefix + key),
    putBlob: (key: string, value: Blob) => blobs.putBlob(prefix + key, value),
    putBlobs: (entries: ReadonlyMap<string, Blob>) => blobs.putBlobs(new Map([...entries].map(([key, value]) => [prefix + key, value]))),
    deleteBlob: (key: string) => blobs.deleteBlob(prefix + key),
    clearBlobs: (part = "") => blobs.clearBlobs(prefix + part),
    pruneBlobs: (keys: KeepBlobKeysInput) => blobs.pruneBlobs(() => {
      const keep = typeof keys === "function" ? keys() : keys;
      return keep && new Set([...keep].map(key => prefix + key));
    }, prefix),
  };
}

function areaKeys(area: string, scope: DraftScope) {
  return Object.keys(localStorage).filter(key => key.startsWith("picagent:" + area + ":") && key.endsWith(":" + scope));
}

const claimKey = (area: string) => "picagent:claim:" + area;

export function hasPendingClaim(area: string) {
  try {
    return Boolean(localStorage.getItem(claimKey(area))) || areaKeys(area, "guest").length > 0;
  } catch {
    return false;
  }
}

interface DraftClaim {
  id: string;
  owner: DraftScope;
  entries: [string, string][];
}

export async function claimGuestDraft(area: string, scope: DraftScope,
  blobStore: Pick<typeof blobs, "movePrefix" | "deleteBlob"> = blobs) {
  if (!scope.startsWith("user:")) return;
  const key = claimKey(area);

  async function finish(claim: DraftClaim) {
    if (!claim.owner.startsWith("user:") || !claim.id || !claim.entries.every(([source, value]) =>
      source.startsWith("picagent:" + area + ":") && source.endsWith(":guest") && typeof value === "string")) {
      throw new Error("草稿恢复记录损坏");
    }
    const source = "guest/" + area + "/";
    const target = claim.owner + "/" + area + "/";
    if (!await blobStore.movePrefix(source, target, key, claim.id)) throw new Error("无法恢复本地草稿");

    const desired = new Map(claim.entries.map(([source, value]) => [source.slice(0, -"guest".length) + claim.owner, value]));
    for (const [destination, value] of desired) localStorage.setItem(destination, value);
    for (const previous of areaKeys(area, claim.owner)) {
      if (!desired.has(previous)) localStorage.removeItem(previous);
    }
    for (const [source, value] of claim.entries) {
      if (localStorage.getItem(source) === value) localStorage.removeItem(source);
    }
    localStorage.removeItem(key);
    await blobStore.deleteBlob(key);
  }

  async function claimCurrentDraft() {
    // Finish the recorded owner's migration before claiming newer guest input.
    // Exceptions leave the journal intact and are handled by DraftBoundary.
    const saved = localStorage.getItem(key);
    if (saved !== null) await finish(JSON.parse(saved));

    const entries: DraftClaim["entries"] = areaKeys(area, "guest").map(source => [source, localStorage.getItem(source)!]);
    if (!entries.length) return;
    const claim = { id: createIdempotencyKey(), owner: scope, entries };
    localStorage.setItem(key, JSON.stringify(claim));
    await finish(claim);
  }

  if (navigator.locks?.request) await navigator.locks.request(key, claimCurrentDraft);
  else await claimCurrentDraft();
}
