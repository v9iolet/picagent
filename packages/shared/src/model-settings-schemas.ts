import * as z from "zod";
import { IMAGE_QUALITIES, MODEL_CAPABILITIES } from "./model-settings.js";

const invalidUrl = "INVALID_MODEL_CHANNEL_URL";
const baseUrl = z.string(invalidUrl).trim().transform((value, ctx) => {
  let url: URL | undefined;
  try { url = new URL(value); } catch { /* Report the same field error as an unsupported protocol. */ }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
    ctx.addIssue({ code: "custom", message: invalidUrl });
    return z.NEVER;
  }
  return url.href.replace(/\/+$/, "");
});
const apiKey = z.string("INVALID_MODEL_CHANNEL_KEY").trim().regex(/^[!-~]*$/, "INVALID_MODEL_CHANNEL_KEY").default("");
const unique = <T>(values: T[]) => [...new Set(values)];
const ratio = /^[1-9]\d{0,3}:[1-9]\d{0,3}$/;
const image = "INVALID_IMAGE_OPTIONS";
const video = "INVALID_VIDEO_OPTIONS";
const models = "INVALID_CHANNEL_MODELS";
const channel = "INVALID_MODEL_CHANNEL";

function options(pattern: RegExp, error: string) {
  return z.array(z.string(error).regex(pattern, error), error).min(1, error).transform(unique);
}
export const imageOptionsSchema = z.object({
  sizes: options(/^(1K|2K|4K)$/, image), aspectRatios: options(ratio, image),
  sizeMode: z.enum(["tier", "pixels"], image), quality: z.enum(IMAGE_QUALITIES, image).optional(),
}, image);
export const videoOptionsSchema = z.object({
  durations: z.array(z.int(video).min(1, video).max(30, video), video).min(1, video)
    .transform(values => unique(values).sort((a, b) => a - b)),
  resolutions: options(/^[1-9]\d*[pk]$/i, video), aspectRatios: options(ratio, video),
  maxReferenceImages: z.int(video).min(0, video).max(30, video),
  maxReferenceVideos: z.int(video).min(0, video).max(10, video),
  supportsAudioToggle: z.boolean(video),
  requiresPublicMediaUrl: z.enum(["videos_only", "all_media"], video),
}, video);

// A model that drops video capability may still carry stale form values.
const channelModel = z.preprocess(value => {
  if (value && typeof value === "object" && "capabilities" in value &&
      Array.isArray(value.capabilities) && !value.capabilities.includes("video")) {
    return { ...value, videoOptions: undefined };
  }
  return value;
}, z.object({
  id: z.string(models).trim().min(1, models),
  capabilities: z.array(z.enum(MODEL_CAPABILITIES, models), models).min(1, models).transform(unique),
  imageOptions: imageOptionsSchema.optional(), videoOptions: videoOptionsSchema.optional(),
}, models));

export const modelChannelSchema = z.object({
  name: z.string(channel).trim().min(1, channel), protocol: z.literal("openai-compatible", channel),
  baseUrl, apiKey,
  models: z.array(channelModel, models).refine(items => new Set(items.map(item => item.id)).size === items.length, models),
}, "INVALID_MODEL_SETTINGS");
export const modelChannelParamsSchema = z.object({ channelId: z.string().min(1) });
export const modelDiscoverySchema = modelChannelParamsSchema.partial().extend({ baseUrl, apiKey });
const ref = z.object({
  channelId: z.string("INVALID_DEFAULT_MODEL"), modelId: z.string("INVALID_DEFAULT_MODEL"),
}, "INVALID_DEFAULT_MODEL").nullish();
export const modelPreferencesSchema = z.object({ image: ref, vision: ref, video: ref }, "INVALID_MODEL_SETTINGS");
export type ModelDiscovery = z.output<typeof modelDiscoverySchema>;
