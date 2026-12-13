import { isIP } from "node:net";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import type { VideoSubmitRequest } from "../types.js";

export class VideoProviderError extends Error {
  constructor(readonly code: string, message: string, readonly status?: number) { super(message); }
}

export function publicVideoUrl(raw: string, base?: URL) {
  const url = URL.parse(raw, base);
  const host = url?.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "") ?? "";
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password ||
    /(^|\.)(localhost|local)$/.test(host) || isIP(host) || !host.includes(".")) {
    throw new VideoProviderError("UNSAFE_VIDEO_URL", "视频地址须指向安全的公网主机");
  }
  return url;
}

export function renderVideoPromptPlaceholders(prompt: string, modelId: string, imageCount: number, videoCount: number) {
  const pattern = /\{\{(IMAGE|VIDEO)_(-?\d+)\}\}|<(Picture|Video) (-?\d+)>|(?<![A-Za-z0-9._%+-])@(Image|Video)(-?\d+)/g;
  return prompt.replace(pattern, (token, internal, i, bracket, j, mention, k) => {
    const image = ["IMAGE", "Picture", "Image"].includes(internal ?? bracket ?? mention);
    const index = Number(i ?? j ?? k);
    if (index < 1 || index > (image ? imageCount : videoCount)) {
      throw new VideoProviderError("INVALID_VIDEO_REFERENCE", `提示词中的 ${token} 超出本次参考素材范围`);
    }
    return /^minimax-h3/i.test(modelId) ? `<${image ? "Picture" : "Video"} ${index}>` : `@${image ? "Image" : "Video"}${index}`;
  });
}

export function buildVideoSubmitBody(request: VideoSubmitRequest) {
  const { channel, images, videos, durationSeconds, resolution, aspectRatio } = request;
  const options = channel.videoOptions ?? defaultVideoOptions(channel.model);
  const h3 = /^minimax-h3/i.test(channel.model);
  if (images.length > options.maxReferenceImages || videos.length > options.maxReferenceVideos ||
    (h3 && images.length + videos.length > 12)) {
    throw new VideoProviderError("VIDEO_REFERENCE_LIMIT_EXCEEDED", "参考素材数量超出当前视频模型上限");
  }
  if (!Number.isInteger(durationSeconds) || !options.durations.includes(durationSeconds) || (h3 && durationSeconds > 15) ||
    !options.aspectRatios.includes(aspectRatio) || (!h3 && !options.resolutions.includes(resolution))) {
    throw new VideoProviderError("INVALID_VIDEO_OPTIONS", "时长、比例或分辨率超出当前视频模型支持范围");
  }
  function requirePublicHttps(raw: string) {
    if (!/^https:\/\//i.test(raw)) throw new VideoProviderError("PUBLIC_MEDIA_URL_REQUIRED", "当前参考素材需要公网 HTTPS 直链");
    publicVideoUrl(raw);
  }
  for (const image of images) {
    if (h3 && options.requiresPublicMediaUrl === "videos_only" && /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) continue;
    requirePublicHttps(image);
  }
  videos.forEach(requirePublicHttps);
  if (!request.prompt.trim()) throw new VideoProviderError("INVALID_VIDEO_PROMPT", "视频提示词不能为空");
  const prompt = renderVideoPromptPlaceholders(request.prompt, channel.model, images.length, videos.length);
  if (h3 && [...prompt].length > 7000) throw new VideoProviderError("VIDEO_PROMPT_TOO_LONG", "视频提示词最多支持 7000 个字符");
  return {
    model: channel.model, prompt, aspect_ratio: aspectRatio,
    ...(h3 ? { seconds: String(durationSeconds) } : { duration: durationSeconds, resolution, generate_audio: request.generateAudio ?? true, watermark: false }),
    ...(images.length ? { image_urls: images } : {}),
    ...(videos.length ? { video_urls: videos } : {}),
  };
}
