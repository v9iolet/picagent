import sharp from "sharp";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";

// Exercise the same /video and /cover routes as MinIO without requiring the published files.
export async function hookMediaStorage(clip, publicMedia = false) {
  const storage = new MemoryStorage(publicMedia);
  for (const [index, hook] of builtinHooks.entries()) {
    const [width, height] = index === 1 ? [320, 180] : [180, 320];
    const cover = await sharp({ create: { width, height, channels: 3, background: "brown" } }).webp().toBuffer();
    await storage.put({ key: hook.videoObjectKey, contentType: "video/mp4", bytes: clip });
    await storage.put({ key: hook.coverObjectKey, contentType: "image/webp", bytes: cover });
  }
  return storage;
}
