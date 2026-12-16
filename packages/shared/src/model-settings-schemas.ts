import * as z from "zod";
import { isModelProtocolFor, MODEL_CAPABILITIES, MODEL_PROTOCOLS, modelProtocols } from "./model-settings.js";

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
const models = "INVALID_CHANNEL_MODELS";
const channel = "INVALID_MODEL_CHANNEL";

export const channelModelSchema = z.strictObject({
  id: z.string(models).trim().min(1, models),
  capability: z.enum(MODEL_CAPABILITIES, models),
  protocol: z.enum(MODEL_PROTOCOLS, models),
}, models).superRefine(({ capability, protocol }, ctx) => {
  if (modelProtocols[protocol].reserved) {
    ctx.addIssue({ code: "custom", path: ["protocol"], message: "MODEL_PROTOCOL_NOT_AVAILABLE" });
  } else if (!isModelProtocolFor(protocol, capability)) {
    ctx.addIssue({ code: "custom", path: ["protocol"], message: "MODEL_PROTOCOL_CAPABILITY_MISMATCH" });
  }
});

export const modelChannelSchema = z.object({
  name: z.string(channel).trim().min(1, channel), baseUrl, apiKey,
  models: z.array(channelModelSchema, models).refine(items =>
    new Set(items.map(item => `${item.capability}:${item.id}`)).size === items.length, models),
}, "INVALID_MODEL_SETTINGS");
export const modelChannelParamsSchema = z.object({ channelId: z.string().min(1) });
export const modelDiscoverySchema = modelChannelParamsSchema.partial().extend({ baseUrl, apiKey });
const ref = z.object({
  channelId: z.string("INVALID_DEFAULT_MODEL"), modelId: z.string("INVALID_DEFAULT_MODEL"),
}, "INVALID_DEFAULT_MODEL").nullish();
export const modelPreferencesSchema = z.object({ image: ref, vision: ref, video: ref }, "INVALID_MODEL_SETTINGS");
export type ModelDiscovery = z.output<typeof modelDiscoverySchema>;
