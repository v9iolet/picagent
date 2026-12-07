import { Readable } from "node:stream";
import type { StorageAdapter, StorageObject } from "../types.js";

export class MemoryStorage implements StorageAdapter {
  private objects = new Map<string, StorageObject>();
  constructor(private readonly publicMediaEnabled = false) {}
  hasPublicMediaUrl() { return this.publicMediaEnabled; }
  async publicMediaUrl(key: string, _expirySeconds = 3600) {
    return this.publicMediaEnabled ? `https://public-storage.test/media/${encodeURIComponent(key)}` : null;
  }
  async put(object: StorageObject) { this.objects.set(object.key, object); }
  async get(key: string) { return this.objects.get(key) ?? null; }
  async stat(key: string) {
    const object = this.objects.get(key);
    return object ? { size: object.bytes.length, contentType: object.contentType } : null;
  }
  async getRange(key: string, start: number, end: number) {
    const object = this.objects.get(key);
    if (!object) throw new Error("OBJECT_NOT_FOUND");
    return Readable.from([object.bytes.subarray(start, end + 1)]);
  }
  async previewUrl(key: string) { return `/api/storage/${encodeURIComponent(key)}`; }
  async delete(key: string) { this.objects.delete(key); }
  keys() { return [...this.objects.keys()]; }
}
