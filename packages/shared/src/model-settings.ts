export const MODEL_CAPABILITIES = ["image", "vision", "video"] as const;
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

/** 协议可以跨能力复用。预留项仅供界面展示，不能保存或调用。 */
export const modelProtocols = {
  "openai-chat": { capabilities: ["vision"], reserved: false },
  "openai-responses": { capabilities: ["vision"], reserved: false },
  "anthropic-messages": { capabilities: ["vision"], reserved: false },
  "gemini-generate-content": { capabilities: ["vision", "image"], reserved: false },
  "openai-images": { capabilities: ["image"], reserved: false },
  "dashscope-images": { capabilities: ["image"], reserved: false },
  "async-image-task": { capabilities: ["image"], reserved: false },
  "openai-videos": { capabilities: ["video"], reserved: false },
  "grok-videos": { capabilities: ["video"], reserved: true },
  "volcengine-ark": { capabilities: ["video"], reserved: true },
} as const satisfies Record<string, { capabilities: readonly ModelCapability[]; reserved: boolean }>;

export type ModelProtocol = keyof typeof modelProtocols;
export const MODEL_PROTOCOLS = Object.keys(modelProtocols) as readonly ModelProtocol[];
export type ModelProtocolFor<Capability extends ModelCapability> = {
  [Protocol in ModelProtocol]: Capability extends typeof modelProtocols[Protocol]["capabilities"][number] ? Protocol : never;
}[ModelProtocol];
export type ImageProtocol = ModelProtocolFor<"image">;
export type TextProtocol = ModelProtocolFor<"vision">;
export type VideoProtocol = ModelProtocolFor<"video">;

export function isModelProtocolFor<Capability extends ModelCapability>(
  protocol: ModelProtocol, capability: Capability,
): protocol is ModelProtocolFor<Capability> {
  return Object.hasOwn(modelProtocols, protocol) && modelProtocols[protocol].capabilities.some(item => item === capability);
}

export function isGoogleAiStudioHost(hostname: string): boolean {
  return hostname.toLowerCase().replace(/\.$/, "") === "generativelanguage.googleapis.com";
}

/** 只在新增模型或补齐旧行时推断。旧文本行由规范化逻辑固定为 openai-chat。 */
export function inferModelProtocol<Capability extends ModelCapability>(
  modelId: string, capability: Capability, baseUrl: string,
): ModelProtocolFor<Capability>;
export function inferModelProtocol(modelId: string, capability: ModelCapability, baseUrl: string): ModelProtocol {
  if (capability === "video") return "openai-videos";
  if (capability === "vision") {
    if (/^claude-/i.test(modelId)) return "anthropic-messages";
    if (/^gemini-/i.test(modelId)) return "gemini-generate-content";
    if (/^(gpt|codex)-/i.test(modelId)) return "openai-responses";
    return "openai-chat";
  }
  const host = URL.parse(baseUrl)?.hostname.replace(/\.$/, "") ?? "";
  if (isGeminiImageModel(modelId) || isGoogleAiStudioHost(host)) return "gemini-generate-content";
  if (/^(?:dashscope[a-z0-9.-]*|.+\.maas)\.aliyuncs\.com$/.test(host)
    || isQwenImageModel(modelId) || /\bwan(?:x|2(?=[.-]|$))/i.test(modelId)) return "dashscope-images";
  return "openai-images";
}

export const IMAGE_QUALITIES = ["low", "medium", "high"] as const;
export type ImageQuality = (typeof IMAGE_QUALITIES)[number];

export interface ImageOptions {
  sizes: string[];
  aspectRatios: string[];
  sizeMode: "tier" | "pixels";
  quality?: ImageQuality;
}

export const GEMINI_IMAGE_ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;

export function isGeminiImageModel(modelId: string): boolean {
  return /gemini-[\w.-]*image|nano-?banana/i.test(modelId);
}

export function isQwenImageModel(modelId: string): boolean {
  return /\bqwen-image/i.test(modelId);
}

function pixelOptions(sizes: string[]): ImageOptions {
  return { sizes, aspectRatios: ["1:1", "2:3", "3:2", "3:4", "4:3", "16:9", "9:16"], sizeMode: "pixels" };
}

function geminiOptions(modelId: string): ImageOptions {
  const sizes = /flash-lite-image/i.test(modelId) ? ["1K"] : ["1K", "2K", "4K"];
  return { sizes, aspectRatios: [...GEMINI_IMAGE_ASPECT_RATIOS], sizeMode: "pixels" };
}

export function defaultImageOptions(modelId: string, { preview = false } = {}): ImageOptions {
  return resolveModelSpec(modelId, "image", !modelId && preview ? "dashscope-images" : "openai-images").imageOptions;
}

export function resolveImageSize(size: string, ratio: string, sizeMode: ImageOptions["sizeMode"]): string {
  if (sizeMode === "tier") return size;
  // 短边沿用实测方图档位；长边取最近的 16 像素，3:4 两种请求（1365/1360）实出均为 1360。
  // 这是请求尺寸而非成品保证：1K 9:16 请求 1024x1824，实出 1027x1824。高档位组合未逐一验证。
  const shortEdge = ({ "1K": 1024, "2K": 2048, "4K": 2880 } as Record<string, number>)[size];
  const match = /^(\d+):(\d+)$/.exec(ratio);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!shortEdge || !width || !height || !Number.isFinite(width / height)) throw new Error("IMAGE_SIZE_UNSUPPORTED");
  const longEdge = 16 * Math.round(shortEdge * Math.max(width, height) / Math.min(width, height) / 16);
  return width >= height ? `${longEdge}x${shortEdge}` : `${shortEdge}x${longEdge}`;
}

export function resolveClosestImageSize(width: number, height: number, options: ImageOptions, targetRatio?: string): string {
  let closest: { size: string; ratio: string; distance: number } | undefined;
  for (const size of options.sizes) {
    for (const ratio of options.aspectRatios) {
      const [candidateWidth, candidateHeight] = resolveImageSize(size, ratio, "pixels").split("x").map(Number);
      const distance = Math.hypot(Math.log(candidateWidth / width), Math.log(candidateHeight / height));
      if (!closest || distance < closest.distance) closest = { size, ratio, distance };
    }
  }
  if (!closest || !Number.isFinite(closest.distance)) throw new Error("IMAGE_SIZE_UNSUPPORTED");
  if (targetRatio && !options.aspectRatios.includes(targetRatio)) throw new Error("IMAGE_SIZE_UNSUPPORTED");
  return resolveImageSize(closest.size, targetRatio ?? closest.ratio, options.sizeMode);
}

export interface VideoOptions {
  durations: number[];
  resolutions: string[];
  aspectRatios: string[];
  maxReferenceImages: number;
  maxReferenceVideos: number;
  supportsAudioToggle: boolean;
  requiresPublicMediaUrl: "videos_only" | "all_media";
}

function videoOptions(overrides: Partial<VideoOptions> = {}): VideoOptions {
  return {
    durations: [5, 8, 10, 15],
    resolutions: ["720p"],
    aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9"],
    maxReferenceImages: 9,
    maxReferenceVideos: 3,
    supportsAudioToggle: true,
    requiresPublicMediaUrl: "all_media",
    ...overrides,
  };
}

function seconds(min: number, max: number) {
  return Array.from({ length: max - min + 1 }, (_, index) => min + index);
}

export function isGrokVideo(id: string) {
  return /^grok-imagine-video\b/i.test(id);
}

export function isWan30(id: string) {
  return /^wan3\.0\b/i.test(id);
}

/** 按系列匹配中转别名和版本后缀。每次解析都创建独立的规格，不共享可变数组。 */
export const modelCatalog = {
  image: [
    { matches: isGeminiImageModel, options: geminiOptions },
    { matches: isQwenImageModel, options: () => pixelOptions(["1K", "2K"]) },
    { matches: (id: string) => /^gpt-image-2(?:[.-]|$)/i.test(id), options: () => pixelOptions(["1K", "2K", "4K"]) },
    { matches: (id: string) => /^grok-imagine-image\b/i.test(id), options: () => pixelOptions(["1K", "2K"]) },
  ],
  video: [
    { matches: (id: string) => /^minimax-h3/i.test(id), options: () => videoOptions({
      resolutions: ["768P"], supportsAudioToggle: false, requiresPublicMediaUrl: "videos_only",
    }) },
    { matches: (id: string) => /seedance-2[.-]5\b/i.test(id), options: () => videoOptions({
      durations: seconds(4, 30), resolutions: ["720p", "1080p"], maxReferenceImages: 30, maxReferenceVideos: 10,
    }) },
    { matches: (id: string) => /seedance/i.test(id), options: (id: string) => videoOptions({
      durations: seconds(4, 15), resolutions: /seedance-2[.-]0-(?:fast|mini)/i.test(id) ? ["720p"] : ["720p", "1080p"],
    }) },
    { matches: (id: string) => /^magi-2\b/i.test(id), options: () => videoOptions({
      durations: seconds(4, 30), resolutions: ["1080p"], maxReferenceImages: 10, maxReferenceVideos: 5,
    }) },
    { matches: isGrokVideo, options: (id: string) => videoOptions({
      durations: seconds(1, 15), resolutions: /-1\.5\b/i.test(id) ? ["480p", "720p", "1080p"] : ["480p", "720p"],
      aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3", "2:3", "3:2", "21:9"],
      maxReferenceImages: 7, maxReferenceVideos: 0, supportsAudioToggle: true, requiresPublicMediaUrl: "videos_only",
    }) },
    { matches: isWan30, options: (id: string) => videoOptions({
      durations: seconds(2, 30), resolutions: [/-720p$/i.test(id) ? "720p" : "1080p"],
      aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3"], maxReferenceImages: 10, maxReferenceVideos: 0,
      supportsAudioToggle: false,
    }) },
  ],
} as const;

export interface ModelSpec {
  imageOptions?: ImageOptions;
  videoOptions?: VideoOptions;
}

export type ModelSpecFor<Capability extends ModelCapability> = {
  image: { imageOptions: ImageOptions };
  video: { videoOptions: VideoOptions };
  vision: Record<never, never>;
}[Capability];

/** 模型 ID 决定规格，只有未收录的模型才使用协议默认值。文本没有生成规格。 */
export function resolveModelSpec<Capability extends ModelCapability>(modelId: string, capability: Capability, protocol: ModelProtocol): ModelSpecFor<Capability>;
export function resolveModelSpec(modelId: string, capability: ModelCapability, protocol: ModelProtocol): ModelSpec {
  if (capability === "video") {
    const entry = modelCatalog.video.find(item => item.matches(modelId));
    return { videoOptions: entry?.options(modelId) ?? videoOptions({ aspectRatios: ["9:16", "16:9", "1:1"] }) };
  }
  if (capability === "image") {
    const entry = modelCatalog.image.find(item => item.matches(modelId));
    if (entry) return { imageOptions: entry.options(modelId) };
    if (protocol === "gemini-generate-content") return { imageOptions: geminiOptions(modelId) };
    if (protocol === "dashscope-images") return { imageOptions: pixelOptions(["1K", "2K"]) };
    return { imageOptions: { sizes: ["1K"], aspectRatios: ["1:1"], sizeMode: "tier" } };
  }
  return {};
}

export function defaultVideoOptions(modelId: string): VideoOptions {
  return resolveModelSpec(modelId, "video", "openai-videos").videoOptions;
}

export interface ChannelModel {
  id: string;
  capability: ModelCapability;
  protocol: ModelProtocol;
}

export interface ModelReference {
  channelId: string;
  modelId: string;
}

export interface ModelChannel {
  id: string;
  name: string;
  baseUrl: string;
  models: ChannelModel[];
  hasApiKey: boolean;
}

export type ModelPreferences = Record<ModelCapability, ModelReference | null>;
export interface ModelSettingsView {
  channels: ModelChannel[];
  preferences: ModelPreferences;
}

export interface ModelChannelInput extends Omit<ModelChannel, "id" | "hasApiKey"> {
  apiKey: string;
}

export interface ModelChannelSnapshot {
  channelId: string;
  channelName: string;
  baseUrl: string;
}

export const capabilityLabels = { image: "生图", vision: "文本", video: "视频" } as const;

export function matchNearestAspectRatio(
  width: number,
  height: number,
  supportedRatios: string[],
): string {
  const candidates = supportedRatios
    .map((label) => {
      const match = /^(\d+):(\d+)$/.exec(label.trim());
      if (!match) return null;
      const w = Number(match[1]);
      const h = Number(match[2]);
      if (!w || !h) return null;
      return { label: label.trim(), value: w / h };
    })
    .filter((item): item is { label: string; value: number } => Boolean(item));
  if (candidates.length === 0) return "1:1";
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return candidates[0].label;
  }
  const targetLog = Math.log(width / height);
  let best = candidates[0];
  let bestDist = Math.abs(targetLog - Math.log(best.value));
  for (let i = 1; i < candidates.length; i += 1) {
    const dist = Math.abs(targetLog - Math.log(candidates[i].value));
    if (dist < bestDist) {
      best = candidates[i];
      bestDist = dist;
    }
  }
  return best.label;
}
