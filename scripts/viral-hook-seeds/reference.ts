import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { ImageProtocol, VideoOptions } from "@picagent/shared/model-settings";
import { waitForImageTask } from "@picagent/core/providers/async-image-task";
import { downloadImageUrl } from "@picagent/core/providers/download-image-url";
import { buildImageRequest, imageEndpoint, readImageResult } from "@picagent/core/providers/image-protocol";
import { modelChannelNetwork } from "@picagent/core/providers/model-channel-network";
import { publicVideoUrl } from "@picagent/core/providers/video-protocol";
import type { MinioStorage } from "@picagent/core/storage/minio-storage";
import type { HookSample } from "@picagent/core/viral-video/hook-library-manifest";
import { atomicWrite, sha256 } from "./media.js";
import { budget, reviewDetails, type ImageAttempt, type ProductImage, type SeedState } from "./state.js";

interface ImageChannel {
  protocol: ImageProtocol;
  model: string;
  baseUrl: string;
  apiKey: string;
  source: { channelId: string };
}

export function publicHttps(raw: string) {
  const url = publicVideoUrl(raw);
  if (!/^https:\/\//i.test(raw) || url.protocol !== "https:") throw new Error("商品图必须使用公网 HTTPS 直链");
  return url;
}

// A missing URL here means the approved local image will be embedded at submission.
export function referenceUrl(state: SeedState, seed: HookSample, policy: VideoOptions["requiresPublicMediaUrl"] = "all_media") {
  const image = state.productImages[seed.id];
  if (image?.review?.status !== "approved") throw new Error(seed.id + " 商品定妆图尚未通过 review-ref");
  if (policy === "videos_only" && seed.referenceUrl === undefined) return;
  try {
    const url = publicHttps(seed.referenceUrl ?? readFileSync(join(state.dir, seed.id, "product-url.secret"), "utf8").trim());
    if (!seed.referenceUrl && (!image.hasPublicUrl || url.host !== image.publicUrlHost)) throw new Error();
    return url.href;
  } catch {
    throw new Error(seed.id + " 缺少有效商品图公网 HTTPS 直链，请配置公网存储或使用 --image-model qwen-image-2.1-pro");
  }
}

async function localImage(state: SeedState, id: string) {
  const bytes = await readFile(join(state.dir, id, "product.png"));
  if (sha256(bytes) !== state.productImages[id].sha256) throw new Error(id + " 商品图 SHA-256 不符");
  return bytes;
}

export async function localImageDataUri(state: SeedState, id: string) {
  const bytes = await localImage(state, id);
  return "data:image/png;base64," + bytes.toString("base64");
}

export async function verifyReference(state: SeedState, id: string, url: string) {
  await localImage(state, id);
  const remote = await downloadImageUrl(url, AbortSignal.timeout(30_000)).catch(() => null);
  if (!remote || sha256(remote.bytes) !== state.productImages[id].sha256) {
    throw new Error(id + " 商品图链接不可达或 SHA-256 不符，请刷新公网直链");
  }
}

export async function reviewReference(state: SeedState, id: string, status: string, reason: string, reviewer: string) {
  const image = state.productImages[id];
  if (!image) throw new Error("没有可审核的商品定妆图");
  if (status === "rejected" && state.tasks.some(task => task.id === id && task.review?.status !== "rejected")) {
    throw new Error("请先退回引用该商品图的视频");
  }
  if (status === "approved") await localImage(state, id);
  image.review = reviewDetails(status, reason, reviewer);
  await state.save();
}

function needsImage(image?: ProductImage) {
  return !image || image.review?.status === "rejected";
}

export function imagePlan(state: SeedState, seeds: HookSample[], maxImages: number) {
  const expectedImages = seeds.filter(s => needsImage(state.productImages[s.id])).length;
  const blockers = state.imageAttempts.filter(a => a.status === "pending").map(a => a.id + " 生图结果未知，请先对账");
  const history = state.imageAttempts.length;
  if (history + expectedImages > budget(maxImages, "--max-images")) blockers.push("预计累计生图超过预算，请缩小 --only 范围");
  return { selected: seeds.length, expectedImages, history, maxImages, size: "1024x1024", blockers };
}

async function requestImage(channel: ImageChannel, prompt: string) {
  const { model, protocol, apiKey } = channel;
  const edits = protocol === "openai-images";
  const endpoint = imageEndpoint(protocol, new URL(channel.baseUrl), model, !edits);
  const image = edits ? await sharp({ create: { width: 512, height: 512, channels: 3, background: "#fff" } }).png().toBuffer() : Buffer.alloc(0);
  const request = buildImageRequest(protocol, endpoint, {
    endpoint: edits ? "/v1/images/edits" : "/v1/images/generations", image, imageMimeType: "image/png", imageFilename: "white.png",
    model, prompt, size: "1024x1024", aspectRatio: "1:1", quality: "high", responseFormat: "url", n: 1,
  }, edits ? [{ bytes: image, mimeType: "image/png", filename: "white.png" }] : [], apiKey);
  const signal = AbortSignal.timeout(10 * 60_000);
  const response = await modelChannelNetwork.fetch(endpoint, { ...request, method: "POST", signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("HTTP " + response.status);
  }
  const result = protocol === "async-image-task" ? await waitForImageTask(response, endpoint, apiKey, signal)
    : readImageResult(protocol, await response.json());
  if ("base64" in result) return { bytes: Buffer.from(result.base64, "base64") };
  const url = publicHttps(result.url);
  const { bytes } = await downloadImageUrl(url.href, signal);
  return { bytes, url };
}

async function saveUrl(dir: string, image: ProductImage, url?: URL) {
  const path = join(dir, "product-url.secret");
  if (url) await atomicWrite(path, url.href, 0o600);
  else await rm(path, { force: true });
  image.hasPublicUrl = !!url;
  image.publicUrlHost = url?.host;
}

export async function prepareReferences(state: SeedState, seeds: HookSample[], ownerUserId: string, channel: ImageChannel,
  max: number, base?: URL, storage?: Pick<MinioStorage, "put" | "publicMediaUrl">) {
  const { blockers } = imagePlan(state, seeds, max);
  if (blockers.length) throw new Error(blockers.join("；"));
  for (const seed of seeds) {
    const { id } = seed;
    const dir = join(state.dir, id);
    if (needsImage(state.productImages[id])) {
      await mkdir(dir, { recursive: true });
      const mediaId = randomUUID(), submitted = new Date().toISOString();
      const attempt: ImageAttempt = { id, mediaId, ownerUserId, submitted, status: "pending" };
      state.imageAttempts.push(attempt);
      await state.save();
      const { bytes, url } = await requestImage(channel, seed.productImagePrompt).catch(() => {
        throw new Error(id + " 生图或下载中断，请先对账，勿重复提交");
      });
      // Decode the full image, but retain the exact bytes served by the gateway for hash checks.
      const decoded = await sharp(bytes, { limitInputPixels: 4096 ** 2 }).raw().toBuffer({ resolveWithObject: true }).catch(() => null);
      if (!decoded || decoded.info.width < 768 || decoded.info.height < 768) {
        attempt.status = "failed";
        await state.save();
        throw new Error(id + " 商品图无法解码或小于 768×768");
      }
      const { width, height } = decoded.info;
      await atomicWrite(join(dir, `product-${mediaId}.png`), bytes);
      await atomicWrite(join(dir, "product.png"), bytes);
      const image: ProductImage = { mediaId, submitted, width, height, sha256: sha256(bytes), model: channel.model,
        channelId: channel.source.channelId, hasPublicUrl: false };
      await saveUrl(dir, image, url);
      state.productImages[id] = image;
      attempt.status = "completed";
      await state.save();
    }
    // Refresh a hosted URL without paying for another image, including after a failed upload.
    const image = state.productImages[id];
    let url: URL;
    if (base) {
      url = publicHttps(base.href);
      url.pathname = url.pathname.replace(/\/?$/, "/") + id + "/product.png";
    } else if (storage) {
      const bytes = await localImage(state, id);
      const key = `viral-hook-refs/${image.mediaId}/product.png`;
      try {
        await storage.put({ key, contentType: (await sharp(bytes).metadata()).mediaType ?? "image/png", bytes });
        url = publicHttps(await storage.publicMediaUrl(key, 3600) ?? "");
      } catch { throw new Error(id + " 商品图上传或签名失败，重跑可复用本地商品图"); }
    } else continue;
    await saveUrl(dir, image, url);
    await state.save();
  }
}
