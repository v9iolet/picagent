import { workspaceOwnerId } from "../auth/request-actor.js";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import type { VideoOptions } from "@picagent/shared/model-settings";
import { parseViralPlatformRatio, validateViralVideoForm, type ViralVideoForm } from "@picagent/shared/viral-video";
import { asRecord } from "../api-response.js";
import { isUuid } from "../http/validators.js";
import { resolvePublishedProductCardSnapshot } from "../product-cards-api.js";
import { VIRAL_ORIGINAL_MAX_BYTES } from "./limits.js";
import type { ViralBatch, ViralProductImage, ViralVersion } from "../repositories/viral-video-repository.js";
import type { StudioDependencies } from "../app-dependencies.js";
import type { StudioServices } from "../services/studio-services.js";
import type { StorageAdapter } from "../types.js";
import { hasAnimationChunk, readBuiltinPortrait } from "./creator-images.js";

export class BatchError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export function retryVideoResolution(options: VideoOptions, previous: unknown) {
  if (typeof previous === "string" && options.resolutions.includes(previous)) return previous;
  if (options.resolutions.length === 1) return options.resolutions[0];
  throw new BatchError("VIDEO_OPTIONS_UNSUPPORTED", "原分辨率不在当前视频模型支持范围内");
}

export async function videoChannel(s: { deps: StudioDependencies }, batch: ViralBatch, target: "new" | "retry" | ViralVersion = "new") {
  const version = typeof target === "object" ? target : undefined;
  const selection = version?.channelSnapshot && version.modelId
    ? { channelId: String(version.channelSnapshot.channelId), modelId: version.modelId } : undefined;
  const channel = await s.deps.modelSettings?.resolve("video", selection);
  if (selection && channel?.source.baseUrl !== version?.channelSnapshot?.baseUrl) {
    throw new BatchError("VIDEO_MODEL_NOT_CONFIGURED", "任务原视频渠道不可用", 503);
  }
  if (!channel || !s.deps.videoProvider) throw new BatchError("VIDEO_MODEL_NOT_CONFIGURED", "请先配置默认视频模型", 503);
  const options = channel.videoOptions;
  const input = batch.inputSnapshot;
  const resolution = version ? version.resolution : input.resolution;
  const ratio = parseViralPlatformRatio(String(input.platformRatio));
  const imageCount = Number(input.productImageCount) + Number(!!batch.creatorSnapshot);
  const hook = batch.hookSnapshot;
  const videoCount = Number(!!(hook?.videoObjectKey || hook?.externalVideoUrl));
  if (!ratio || !options.aspectRatios.includes(ratio.aspectRatio) || !options.durations.includes(Number(input.durationSeconds)) ||
      (target !== "retry" && !options.resolutions.includes(String(resolution))) || imageCount > options.maxReferenceImages ||
      videoCount > options.maxReferenceVideos || (/^minimax-h3/i.test(channel.model) && (imageCount + videoCount > 12 || Number(input.durationSeconds) > 15))) {
    throw new BatchError("VIDEO_OPTIONS_UNSUPPORTED", "素材数量、画面比例、时长或分辨率超出当前视频模型支持范围");
  }
  if (!s.deps.storage.hasPublicMediaUrl() && ((hook?.videoSourceKind === "upload" && hook.videoObjectKey) ||
      options.requiresPublicMediaUrl === "all_media")) throw new BatchError("PUBLIC_MEDIA_URL_REQUIRED", "当前参考素材需要公网 HTTPS 直链");
  return channel;
}

async function normalizeProduct(entry: unknown) {
  const invalid = () => new BatchError("INVALID_PRODUCT_IMAGE", "请上传 20 MiB 以内的静态 PNG、JPEG 或 WebP 商品实拍图");
  const data = asRecord(entry);
  const raw = typeof entry === "string" ? entry : data.dataUrl ?? data.bytesBase64 ?? data.base64;
  if (typeof raw !== "string" || raw.length > 4 * Math.ceil(VIRAL_ORIGINAL_MAX_BYTES / 3) + 64) throw invalid();
  const prefix = /^data:(image\/(?:jpeg|png|webp));base64,/i.exec(raw);
  const encoded = raw.slice(prefix?.[0].length ?? 0);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw invalid();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > VIRAL_ORIGINAL_MAX_BYTES) throw invalid();
  try {
    const image = sharp(bytes, { limitInputPixels: 40_000_000 });
    const meta = await image.metadata();
    const mime = "image/" + meta.format;
    if (!["png", "jpeg", "webp"].includes(meta.format) || (meta.pages ?? 1) > 1 ||
        (meta.format === "png" && hasAnimationChunk(bytes)) ||
        (prefix && prefix[1].toLowerCase() !== mime) || (data.mimeType != null && String(data.mimeType).toLowerCase() !== mime)) throw invalid();
    const { data: original, info } = await image.rotate().toBuffer({ resolveWithObject: true });
    const thumbnail = await sharp(original).resize({ width: 420, height: 280, fit: "inside", withoutEnlargement: true }).jpeg().toBuffer();
    return { original, thumbnail, width: info.width, height: info.height, mimeType: mime, ext: meta.format,
      filename: typeof data.filename === "string" ? data.filename : "product." + meta.format };
  } catch { throw invalid(); }
}

export async function requiredObject(storage: StorageAdapter, key: string) {
  const object = await storage.get(key);
  if (!object) throw new BatchError("MEDIA_NOT_FOUND", "批次参考素材不可读取", 503);
  return object;
}

export async function resolveVideoReferences(s: StudioServices, body: Record<string, unknown>) {
  const card = await resolvePublishedProductCardSnapshot(body.productCardId, s.productCardRepository);
  if (!card.ok) throw new BatchError("PRODUCT_CARD_NOT_AVAILABLE", "请选择已发布的商品信息卡", workspaceOwnerId() ? card.response.status : 400);
  const repo = s.viralVideoRepository;
  const hook = isUuid(body.hookId) ? await repo.getHook(body.hookId) : null;
  const creator = isUuid(body.creatorId) ? await repo.getCreator(body.creatorId.toLowerCase()) : null;
  if ((body.hookId != null && !hook) || (body.creatorId != null && !creator)) throw new BatchError("INVALID_REFERENCE", "所选钩子或达人不可用", workspaceOwnerId() ? 404 : 400);
  return { card, hook, creator };
}

export async function prepareBatch(s: StudioServices, payload: unknown, keys: string[], { card, hook, creator }: Awaited<ReturnType<typeof resolveVideoReferences>>) {
  const body = asRecord(payload);
  const entries = body.productImages ?? body.images;
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 5) throw new BatchError("INVALID_PRODUCT_IMAGES", "请上传 1–5 张商品原图");
  const input = { productImageCount: entries.length, productCardId: card.snapshot?.cardId, sellingPoints: body.sellingPoints ?? "",
    market: body.market, language: body.language, platformRatio: body.platformRatio, durationSeconds: body.durationSeconds,
    resolution: body.resolution, creationMode: body.creationMode, needPostCopy: body.needPostCopy,
    ...(body.creationMode === "viral_type" ? { viralTypes: body.viralTypes } : { customScript: body.customScript, customScriptCount: body.customScriptCount }) };
  if (typeof input.market !== "string" || typeof input.language !== "string" || typeof input.platformRatio !== "string" ||
      typeof input.durationSeconds !== "number" || typeof input.resolution !== "string" || typeof input.sellingPoints !== "string" ||
      (input.creationMode === "viral_type" && (typeof body.viralTypes !== "object" || Array.isArray(body.viralTypes)))) {
    throw new BatchError("INVALID_VIDEO_FORM", "请检查批次输入格式");
  }
  const suiteId = randomUUID();
  const batch: ViralBatch = { suiteId, inputSnapshot: input, productCardSnapshot: card.snapshot && { ...card.snapshot },
    creatorSnapshot: creator && { ...creator }, hookSnapshot: hook && { ...hook }, planSnapshot: null };
  if (!await s.deps.modelSettings?.resolve("vision")) throw new BatchError("VISION_MODEL_NOT_CONFIGURED", "请先配置默认文本模型", 503);
  const channel = await videoChannel(s, batch);
  const errors = validateViralVideoForm(input as unknown as ViralVideoForm, channel.videoOptions);
  if (typeof input.needPostCopy !== "boolean" || errors.length) throw new BatchError("INVALID_VIDEO_FORM", errors[0] ?? "请选择是否生成社媒文案");
  const images: ViralProductImage[] = [];
  const put = async (key: string, bytes: Buffer, contentType: string) => {
    keys.push(key);
    await s.deps.storage.put({ key, bytes, contentType });
  };
  for (const entry of entries) {
    const img = await normalizeProduct(entry);
    const id = randomUUID();
    const prefix = `viral-videos/${suiteId}/products/${id}`;
    const objectKey = prefix + "." + img.ext;
    const thumbnailObjectKey = prefix + "-thumb.jpg";
    await put(objectKey, img.original, img.mimeType);
    await put(thumbnailObjectKey, img.thumbnail, "image/jpeg");
    images.push({ id, suiteId, ordinal: images.length + 1, filename: img.filename, mimeType: img.mimeType,
      objectKey, thumbnailObjectKey, width: img.width, height: img.height, sha256: createHash("sha256").update(img.original).digest("hex") });
  }
  if (creator && !creator.objectKey) {
    const bytes = await readBuiltinPortrait(creator.externalImageUrl);
    if (!bytes) throw new BatchError("INVALID_CREATOR_IMAGE", "系统达人图片不可用");
    const key = `viral-videos/${suiteId}/creator.webp`;
    await put(key, bytes, "image/webp");
    await put(key + ".thumb.webp", await sharp(bytes).resize(240,240,{fit:"inside"}).webp().toBuffer(), "image/webp");
    Object.assign(batch.creatorSnapshot!, { objectKey: key, thumbnailObjectKey: key + ".thumb.webp" });
  }
  const d = new Date();
  const [m,day,h,min] = [d.getMonth()+1,d.getDate(),d.getHours(),d.getMinutes()].map(n => String(n).padStart(2,"0"));
  return { batch, images, channel, name: card.snapshot?.name ?? `爆款视频 · ${m}-${day} ${h}:${min}` };
}
