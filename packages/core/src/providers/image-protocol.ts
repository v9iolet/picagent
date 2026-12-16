import { GEMINI_IMAGE_ASPECT_RATIOS, isGoogleAiStudioHost, type ImageProtocol, matchNearestAspectRatio, resolveImageSize } from "@picagent/shared/model-settings";
import type { ImageEditRequest } from "../types.js";

type SyncImageProtocol = Exclude<ImageProtocol, "async-image-task">;

type InputImages = NonNullable<ImageEditRequest["images"]>;

export function imageEndpoint(protocol: ImageProtocol, base: URL, model: string, textOnly = false): URL {
  if (protocol === "async-image-task") {
    const prefix = base.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
    base.pathname = `${prefix}/v1/task/submit`;
    return base;
  }
  if (protocol === "gemini-generate-content") {
    const prefix = base.pathname.replace(/\/+$/, "").replace(/\/(?:v1beta\/openai|v1beta|v1)$/, "");
    const modelId = model.replace(/^models\//i, "");
    const endpoint = new URL(base.origin);
    endpoint.pathname = `${prefix}/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
    return endpoint;
  }
  if (base.pathname === "/") base.pathname = "/v1";
  const path = protocol === "dashscope-images" || textOnly ? "images/generations" : "images/edits";
  return new URL(path, base.href.replace(/\/?$/, "/"));
}

const IMAGE_TIERS = ["1K", "2K", "4K"] as const;
type ImageTier = (typeof IMAGE_TIERS)[number];

function isImageTier(size: string): size is ImageTier {
  return IMAGE_TIERS.some((tier) => tier === size);
}

function pixelDimensions(size: string): [number, number] {
  const match = /^(\d+)x(\d+)$/i.exec(size);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new Error("IMAGE_SIZE_UNSUPPORTED");
  }
  return [width, height];
}

function dashScopeSize(size: string): string {
  if (isImageTier(size)) return size === "1K" ? "1024x1024" : "2048x2048";
  let [width, height] = pixelDimensions(size);
  const maxPixels = 2048 ** 2;
  if (width * height > maxPixels) {
    const scale = Math.sqrt(maxPixels / (width * height));
    width = 16 * Math.floor(width * scale / 16);
    height = 16 * Math.floor(height * scale / 16);
    if (width === 0 || height === 0) throw new Error("IMAGE_SIZE_UNSUPPORTED");
  }
  return `${width}x${height}`;
}

type GeminiAspectRatio = (typeof GEMINI_IMAGE_ASPECT_RATIOS)[number];
// Gemini 原生像素表的 1K 档，2K 和 4K 分别将宽高乘以 2 和 4。
const GEMINI_1K_PIXELS: Record<GeminiAspectRatio, [number, number]> = {
  "1:1": [1024, 1024], "2:3": [848, 1264], "3:2": [1264, 848],
  "3:4": [896, 1200], "4:3": [1200, 896], "4:5": [928, 1152], "5:4": [1152, 928],
  "9:16": [768, 1376], "16:9": [1376, 768], "21:9": [1584, 672],
};

function geminiImageConfig(size: string) {
  if (isImageTier(size)) return { imageSize: size };
  const [width, height] = pixelDimensions(size);
  const aspectRatio = matchNearestAspectRatio(width, height, [...GEMINI_IMAGE_ASPECT_RATIOS]) as GeminiAspectRatio;
  const [nativeWidth, nativeHeight] = GEMINI_1K_PIXELS[aspectRatio];
  const distance = (w: number, h: number) => Math.hypot(Math.log(w / width), Math.log(h / height));
  let imageSize: ImageTier = "1K";
  let closest = Infinity;
  for (const [index, tier] of IMAGE_TIERS.entries()) {
    // 同时识别工作台按通用公式换算的像素，以及该档位在 Gemini 文档里的像素。
    const [w, h] = pixelDimensions(resolveImageSize(tier, aspectRatio, "pixels"));
    const scale = 2 ** index;
    const candidate = Math.min(distance(w, h), distance(nativeWidth * scale, nativeHeight * scale));
    if (candidate < closest) {
      closest = candidate;
      imageSize = tier;
    }
  }
  return { aspectRatio, imageSize };
}

function dataUri(bytes: Buffer, mimeType: string) {
  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

export function buildImageRequest(protocol: ImageProtocol, endpoint: URL, request: ImageEditRequest, images: InputImages, apiKey: string): { headers: Record<string, string>; body: string | FormData } {
  const authorization = `Bearer ${apiKey}`;
  if (protocol === "openai-images") {
    if (request.endpoint === "/v1/images/generations") {
      return { headers: { authorization, "content-type": "application/json" }, body: JSON.stringify({
        model: request.model, prompt: request.prompt, size: request.size, quality: request.quality, n: 1,
        response_format: request.responseFormat,
        ...(isImageTier(request.size) && request.aspectRatio && { aspect_ratio: request.aspectRatio }),
      }) };
    }
    const form = new FormData();
    form.append("model", request.model);
    for (const item of images) form.append("image", new Blob([Uint8Array.from(item.bytes)], { type: item.mimeType }), item.filename);
    if (request.mask) form.append("mask", new Blob([Uint8Array.from(request.mask)], { type: request.maskMimeType ?? "image/png" }), request.maskFilename ?? "mask.png");
    form.append("prompt", request.prompt);
    form.append("size", request.size);
    form.append("quality", request.quality);
    form.append("n", String(request.n));
    form.append("response_format", request.responseFormat);
    return { headers: { authorization }, body: form };
  }

  const contentType = { "content-type": "application/json" };
  if (protocol === "async-image-task") {
    if (images.length > 16) throw new Error("IMAGE_REFERENCE_LIMIT_EXCEEDED");
    const config = geminiImageConfig(request.size);
    const aspectRatio = request.aspectRatio ?? config.aspectRatio ?? "1:1";
    const body = JSON.stringify({ model: request.model, input: {
      prompt: request.prompt,
      ...(images.length && { images: images.map(({ bytes, mimeType }) => dataUri(bytes, mimeType)) }),
      ...(request.mask && { mask: dataUri(request.mask, request.maskMimeType ?? "image/png") }),
      size: isImageTier(request.size) ? resolveImageSize(request.size, aspectRatio, "pixels") : request.size,
      quality: request.quality, aspect_ratio: aspectRatio, image_size: config.imageSize, n: request.n,
    } });
    return { headers: { ...contentType, authorization }, body };
  }
  if (request.mask) throw new Error("IMAGE_MASK_UNSUPPORTED");
  if (protocol === "dashscope-images") {
    if (images.length > 10) throw new Error("IMAGE_REFERENCE_LIMIT_EXCEEDED");
    const body = JSON.stringify({
      model: request.model,
      prompt: request.prompt,
      n: 1,
      size: dashScopeSize(isImageTier(request.size) && request.aspectRatio
        ? resolveImageSize(request.size, request.aspectRatio, "pixels") : request.size),
      ...(images.length && { image: images.map(({ bytes, mimeType }) => dataUri(bytes, mimeType)) }),
    });
    return { headers: { ...contentType, authorization }, body };
  }
  const body = JSON.stringify({
    contents: [{
      role: "user",
      parts: [
        { text: request.prompt },
        ...images.map(({ bytes, mimeType }) => ({ inline_data: { mime_type: mimeType, data: bytes.toString("base64") } })),
      ],
    }],
    generationConfig: { responseModalities: ["IMAGE"], imageConfig: { ...geminiImageConfig(request.size), ...(request.aspectRatio && { aspectRatio: request.aspectRatio }) } },
  });
  const headers = { ...contentType, "x-goog-api-key": apiKey, ...(!isGoogleAiStudioHost(endpoint.hostname) && { authorization }) };
  return { headers, body };
}

type GeminiInlineData = { data?: string; mime_type?: string; mimeType?: string };
type GeminiFileData = { file_uri?: string; fileUri?: string };
interface GeminiImagePart {
  inline_data?: GeminiInlineData;
  inlineData?: GeminiInlineData;
  file_data?: GeminiFileData;
  fileData?: GeminiFileData;
}

interface ImagePayload {
  data?: Array<{ b64_json?: string; url?: string }>;
  candidates?: Array<{ content?: { parts?: GeminiImagePart[] } }>;
}

type ImageResponse = { base64: string; mimeType: string; dataCount?: number } | { url: string; dataCount?: number };

export function readImageResult(protocol: SyncImageProtocol, payload: ImagePayload): ImageResponse {
  if (protocol === "gemini-generate-content") {
    const parts = payload?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        const inline = part?.inline_data ?? part?.inlineData;
        const base64 = inline?.data;
        if (typeof base64 === "string" && base64.trim()) {
          const mimeType = inline?.mime_type ?? inline?.mimeType;
          return { base64, mimeType: typeof mimeType === "string" && mimeType.trim() ? mimeType : "image/png" };
        }
        const file = part?.file_data ?? part?.fileData;
        const url = file?.file_uri ?? file?.fileUri;
        if (typeof url === "string" && url.trim()) return { url };
      }
    }
  } else {
    const item = payload?.data?.[0];
    if (typeof item?.b64_json === "string" && item.b64_json.trim()) {
      return { base64: item.b64_json, mimeType: "image/png", dataCount: payload.data?.length };
    }
    if (typeof item?.url === "string" && item.url.trim()) return { url: item.url, dataCount: payload.data?.length };
  }
  throw new Error("INVALID_PROVIDER_RESPONSE");
}
