import { workspacePath } from "../workspace-path.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { creatorSeeds } from "./creator-seeds.js";
import sharp from "sharp";
import { fail } from "../api-errors.js";
import { ok } from "../api-response.js";
import { VIRAL_ORIGINAL_MAX_BYTES } from "./limits.js";
import type { StudioServices } from "../services/studio-services.js";
import type { CreatorView } from "@picagent/shared/viral-video-creators";
import type { CreatorRecord } from "./creator-record.js";

const builtinCreatorPortraitUrls = new Set(creatorSeeds
  .map(creator => creator.externalImageUrl)
  .filter((url): url is string => url !== null && /^\/viral-video\/creators\/portrait-[1-9]\d*\.webp$/.test(url)));

export async function readBuiltinPortrait(path: string | null) {
  if (!path || !builtinCreatorPortraitUrls.has(path)) return null;
  return readFile(workspacePath("apps/web/dist" + path)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return readFile(workspacePath("apps/web/public" + path));
  });
}

export function creatorView(record: CreatorRecord): CreatorView {
  const { objectKey, thumbnailObjectKey, externalImageUrl, ...profile } = record;
  const base = "/api/viral-video/creators/" + record.id;
  return { ...profile, imageUrl: externalImageUrl ?? base + "/image", thumbnailUrl: externalImageUrl ?? base + "/thumbnail" };
}

// libvips can decode just the first frame of an animated PNG.
export function hasAnimationChunk(png: Buffer) {
  for (let offset = 8; offset + 12 <= png.length; offset += png.readUInt32BE(offset) + 12) {
    if (png.toString("ascii", offset + 4, offset + 8) === "acTL") return true;
  }
  return false;
}

async function normalizePortrait(bytes: Buffer) {
  if (!bytes.length || bytes.length > VIRAL_ORIGINAL_MAX_BYTES) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: 64_000_000 });
    const meta = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format) || (meta.pages ?? 1) > 1 ||
        !(meta.width >= 256) || !(meta.height >= 256) || (meta.format === "png" && hasAnimationChunk(bytes))) return null;
    const oriented = image.rotate();
    const original = await oriented.clone().webp({ quality: 91 }).toBuffer();
    const thumbnail = await oriented.resize(240, 240, { fit: "inside" }).webp().toBuffer();
    return { original, thumbnail };
  } catch { return null; }
}

type ProfileInput = Pick<CreatorRecord, "name" | "sourceKind" | "regionKeys" | "profileSummary" | "formSnapshot">;
export async function savePortrait(services: StudioServices, bytes: Buffer, profile: ProfileInput) {
  const images = await normalizePortrait(bytes);
  if (!images) return fail("INVALID_CREATOR_IMAGE", profile.sourceKind === "ai_generated" ? 502 : 400,
    "请使用不超过 20 MiB、宽高均至少 256 像素的静态 PNG、JPEG 或 WebP 图片");
  const id = randomUUID();
  const objectKey = `viral-creators/${id}/image.webp`;
  const thumbnailObjectKey = `viral-creators/${id}/thumbnail.webp`;
  const record = { ...profile, id, isBuiltin: false, sortOrder: 0, objectKey, thumbnailObjectKey, externalImageUrl: null, createdAt: new Date().toISOString() };
  const { storage } = services.deps;
  try {
    await storage.put({ key: objectKey, bytes: images.original, contentType: "image/webp" });
    await storage.put({ key: thumbnailObjectKey, bytes: images.thumbnail, contentType: "image/webp" });
    await services.viralVideoRepository.addCreator(record);
  } catch {
    await Promise.allSettled([storage.delete(objectKey), storage.delete(thumbnailObjectKey)]);
    return fail("CREATOR_SAVE_FAILED", 503, "达人保存失败，请稍后重试");
  }
  return ok(creatorView(record), 201);
}
