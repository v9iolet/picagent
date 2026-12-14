import { createIdempotencyKey } from "../api/http";
import { createIdbBlobStore, type KeepBlobKeysInput, type StorageLike } from "./draft-storage";

export type DraftScope = "guest" | "offline" | `user:${string}`;
export function draftScope(auth: { authEnabled: boolean; authenticated?: boolean; user: { id: string } | null } | null): DraftScope {
  if (!auth?.authEnabled) return "offline";
  if (auth.authenticated === false || !auth.user) return "guest";
  return `user:${auth.user.id}`;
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

function readClaim(area: string, saved: string): DraftClaim | null {
  const claim = JSON.parse(saved);
  if (Array.isArray(claim?.entries) && !claim.entries.length) return null;
  if (typeof claim?.owner !== "string" || !claim.owner.startsWith("user:") ||
      typeof claim.id !== "string" || !claim.id || !Array.isArray(claim.entries) ||
      !claim.entries.every((pair: unknown) => Array.isArray(pair) && pair.length === 2 &&
        typeof pair[0] === "string" && pair[0].startsWith("picagent:" + area + ":") &&
        pair[0].endsWith(":guest") && typeof pair[1] === "string")) {
    throw new Error("草稿恢复记录损坏");
  }
  return claim;
}

const pendingClaims = new Map<string, Promise<void>>();

export async function claimGuestDraft(area: string, scope: DraftScope,
  blobStore: Pick<typeof blobs, "withClaimTransaction"> = blobs) {
  if (!scope.startsWith("user:")) return;
  const key = claimKey(area);

  async function claimCurrentDraft() {
    let recovering: boolean;
    do {
      recovering = false;
      let journal = "";
      // Both phases acquire the same IDB store before inspecting localStorage.
      // A competing tab can help finish a committed move, but cannot elect a second owner.
      await blobStore.withClaimTransaction(key, (marker, tx) => {
        const saved = localStorage.getItem(key);
        let claim = saved === null ? null : readClaim(area, saved);
        if (claim) {
          recovering = true;
          journal = saved!;
        } else {
          if (saved !== null) {
            localStorage.removeItem(key);
            tx.clearMarker();
          }
          const entries: DraftClaim["entries"] = areaKeys(area, "guest").map(source => [source, localStorage.getItem(source)!]);
          if (!entries.length) return;
          claim = { id: createIdempotencyKey(), owner: scope, entries };
          journal = JSON.stringify(claim);
          localStorage.setItem(key, journal);
        }
        if (marker === claim.id) return;
        tx.movePrefix("guest/" + area + "/", claim.owner + "/" + area + "/");
        tx.setMarker(claim.id);
      });
      if (!journal) return;

      await blobStore.withClaimTransaction(key, (marker, tx) => {
        if (localStorage.getItem(key) !== journal) return;
        const claim: DraftClaim = JSON.parse(journal);
        if (marker !== claim.id) return;
        const desired = new Map(claim.entries.map(([source, value]) => [source.slice(0, -"guest".length) + claim.owner, value]));
        for (const [destination, value] of desired) localStorage.setItem(destination, value);
        for (const previous of areaKeys(area, claim.owner)) {
          if (!desired.has(previous)) localStorage.removeItem(previous);
        }
        for (const [source, value] of claim.entries) {
          if (localStorage.getItem(source) === value) localStorage.removeItem(source);
        }
        localStorage.removeItem(key);
        tx.clearMarker();
      });
    } while (recovering);
  }

  const previous = pendingClaims.get(area);
  const next = (previous ?? Promise.resolve()).catch(() => {}).then(claimCurrentDraft);
  pendingClaims.set(area, next);
  try { await next; }
  finally { if (pendingClaims.get(area) === next) pendingClaims.delete(area); }
}
