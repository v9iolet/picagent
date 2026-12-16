import * as z from "zod";
import { SELLING_POINT_LAYOUTS } from "./selling-point-layouts.js";
import { TEXT_OVERLAY_MODES } from "./suite-categories.js";
import { SUITE_DOMAIN_OPTIONS } from "./suite-domains.js";
import { REDRAW_MODES, SUITE_REPAIR_PRESETS } from "./suite-repair-presets.js";
import { nonEmptyStringSchema, UUID_RE } from "./validation.js";
import { ADDITIONAL_PROMPT_MAX_LENGTH } from "./workbench-delivery.js";
import { VIRAL_CREATOR_ATTRIBUTES, VIRAL_HOOK_CATEGORIES, VIRAL_MARKETS } from "./viral-video.js";
import { hookMetadataFiltersSchema, hookMetadataPatchSchema } from "./viral-video-hooks.js";

const text = z.string();
const fields = z.record(text, z.unknown());
const ids = z.array(text);
const imageType = z.enum(["main", "detail"]);
const uuid = text.regex(UUID_RE);
export const idempotencyHeadersSchema = z.looseObject({ "idempotency-key": nonEmptyStringSchema });
export const suiteOriginSchema = z.enum(["suite_studio", "canvas", "replica", "aplus", "viral_video"]);
export const suiteNameSchema = z.object({ name: nonEmptyStringSchema });
export const suiteCreateSchema = suiteNameSchema.extend({
  origin: suiteOriginSchema.extract(["suite_studio", "canvas"]).optional(),
  cloneFrom: z.object({ suiteId: uuid, imageIds: z.array(uuid).min(1).max(6) }).optional(),
});
export const layoutRenderModeSchema = z.enum(["text_only", "visual_guide", "layered_composite"]);
export const suiteConfigSchema = z.looseObject({
  visualAuditMode: z.enum(["off", "high_risk"]).optional(),
  maxAuditCount: z.int().nonnegative().optional(),
  layoutRenderMode: layoutRenderModeSchema.optional(),
  textOverlayMode: z.enum(TEXT_OVERLAY_MODES).default("standard"),
  productDomain: z.enum(SUITE_DOMAIN_OPTIONS.map(domain => domain.code)).optional(),
  platform: text.nullish(), targetMarket: text.nullish(), outputLanguage: text.nullish(), sellingPoints: text.nullish(),
  productCardId: text.nullish(), listingCopy: z.boolean().optional(), visualQc: z.boolean().optional(), excludedCategories: ids.optional(), mode: text.optional(), counts: fields.optional(),
  aspectRatio: text.optional(), size: text.optional(), visualStyle: text.optional(), refineBaseImages: z.boolean().optional(),
});
export const suitePipelineSchema = z.looseObject({
  suiteId: text.optional(), cloneFrom: z.union([text, z.looseObject({ suiteId: text.optional() })]).nullish(),
  config: suiteConfigSchema.optional(),
});
export const suiteResumeSchema = z.looseObject({
  action: text.optional(), supplementText: text.optional(), counts: fields.optional(), removedCategories: ids.optional(),
});
export const templateInputSchema = z.looseObject({ templateVersionId: text.optional(), dynamicInput: fields.optional() });
export const structurePlanSchema = templateInputSchema.extend({
  humanInput: fields.optional(), useOriginalImages: z.boolean().optional(),
  selectedChunks: z.array(z.object({ id: text, version: text })).optional(),
});
export const structureReviewSchema = z.object({
  structure: z.looseObject({
    mainAllocation: fields.optional(), detailImageCount: z.int().optional(),
    categoryAllocations: z.array(fields).optional(), globalStyleCard: fields.optional(),
  }).optional(),
});
export const planSnapshotSchema = z.object({ planSnapshotId: text.optional(), templateVersionId: text.optional() });
export const planEditSchema = z.object({ items: z.array(z.looseObject({
  imageType: imageType.optional(), title: text, purpose: text, prompt: text,
})) });
export const taskPatchSchema = z.looseObject({
  title: text.optional(), purpose: text.optional(), promptDraft: text.optional(), status: text.optional(),
  imageType: imageType.optional(), sourceInputImageId: text.nullish(), generationParams: fields.optional(),
});
export const customTaskSchema = taskPatchSchema.extend({ title: nonEmptyStringSchema, promptDraft: nonEmptyStringSchema });
export const taskVisualAuditSchema = z.strictObject({ versionId: uuid.optional() });
export const taskVisualAuditResultSchema = z.object({ taskId: uuid, versionId: uuid, status: z.literal("pending") });
export const taskRelayoutSchema = z.strictObject({
  layoutId: z.enum(SELLING_POINT_LAYOUTS.map(layout => layout.id)),
  renderMode: layoutRenderModeSchema.optional(),
});
export const taskRelayoutResultSchema = z.object({ taskId: uuid, batchId: uuid });
export const layoutIconSchema = z.enum([
  "bolt", "drop", "shield", "sun", "feather", "gear", "search", "ruler",
  "star", "wind", "chip", "heart", "lock", "battery", "package", "check",
]);
const overlayText = text.trim().min(1).max(160).regex(/^[^\x00-\x1f]+$/);
export const taskRecompositeTextSchema = z.strictObject({
  versionId: uuid.optional(), headline: overlayText, subheadline: overlayText.nullish(),
  items: z.array(z.strictObject({
    icon: layoutIconSchema.optional(), title: overlayText, subtitle: overlayText.optional(),
  })).max(3).optional(),
});
export const taskRecompositeResultSchema = z.object({
  version: z.looseObject({
    id: uuid, taskId: uuid, versionNumber: z.int(), isCurrent: z.boolean(), isFinal: z.boolean(),
    sha256: text, previewUrl: text, width: z.int(), height: z.int(), mimeType: z.literal("image/png"),
    promptSnapshot: fields, contextSnapshot: fields,
  }),
});
export type TaskRelayout = z.infer<typeof taskRelayoutSchema>;
export type TaskRecompositeText = z.infer<typeof taskRecompositeTextSchema>;
export const taskGenerationSchema = z.looseObject({
  repairPreset: z.enum(SUITE_REPAIR_PRESETS.map(preset => preset.id)).optional(),
  redrawMode: z.enum(REDRAW_MODES).optional(),
  promptDraft: text.optional(), additionalPrompt: text.max(ADDITIONAL_PROMPT_MAX_LENGTH).optional(), editSourceVersionId: text.nullish(),
});
export const batchGenerationSchema = z.looseObject({ taskIds: ids.optional() });
export const batchParamsSchema = batchGenerationSchema.extend({
  imageType: z.enum(["main", "detail", "all"]).optional(), generationParams: fields.optional(),
});
export const whiteResourceSchema = z.object({ resourceIds: ids.optional(), resourceId: text.optional() });
export const versionSelectionSchema = z.object({ selection: z.enum(["current", "final"]) });
export const layoutSchema = z.looseObject({
  layoutVersion: z.int().optional(), viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number() }).optional(),
  nodes: z.array(fields).optional(), groups: z.array(fields).optional(),
});
export const styleOverrideSchema = z.object({ styleOverride: text.nullish() });
export const canvasImportSchema = z.object({ name: text.optional(), targetSuiteId: text.nullish(), taskGroupId: text.optional() });
export const listingGenerationSchema = z.object({
  sourceSuiteId: text.optional(), generate: z.boolean().optional(), platform: text.optional(),
  targetMarket: text.optional(), outputLanguage: text.optional(), sellingPoints: text.optional(),
});
export const listingVersionSchema = z.object({ content: fields });
export const listingQuerySchema = z.object({ limit: text.optional(), offset: text.optional() });

const imageUpload = z.looseObject({ filename: nonEmptyStringSchema, mimeType: nonEmptyStringSchema, bytesBase64: nonEmptyStringSchema });
export const replicaSchema = z.looseObject({
  references: z.array(imageUpload.extend({ remark: text.nullish() })).min(1, "REPLICA_REFERENCES_REQUIRED").max(6, "REPLICA_TOO_MANY_REFERENCES"),
  products: z.array(fields).max(6, "REPLICA_TOO_MANY_PRODUCTS").nullish(), sceneType: text, cloneLevel: z.enum(["compose", "high"]),
  unifiedRequirement: text.nullish(), productInfo: text.nullish(), productCardId: text.nullish(),
  styleUnified: z.boolean().optional(), language: text.optional(), ratio: text.optional(), size: text.optional(),
});
export const replicaAssetSchema = z.object({ title: text.optional() });
export const aplusWriteSchema = z.looseObject({
  suiteId: text.optional(), productCardId: text.nullish(), inputImageIds: ids.optional(), productInfo: text.optional(),
});
export const aplusPlanSchema = aplusWriteSchema.extend({
  platform: text, targetMarket: text, language: text, visualStyle: text.nullish(),
  modules: ids, sizePresets: ids, resolution: z.enum(["1K", "2K"]).optional(),
});
export const aplusConfirmSchema = aplusPlanSchema.extend({
  resolution: z.enum(["1K", "2K"]), productCardRevision: z.int().positive().nullish(), inputImageIds: ids.min(1).max(6),
});
export const aplusOrderSchema = z.object({ modules: ids });
export const aplusEditSchema = z.looseObject({ modules: z.array(fields) });
export const editorSessionSchema = z.object({ sourceVersionId: text.optional() });
export const editorOperationSchema = z.object({
  operation: z.looseObject({ id: text.optional(), type: text.optional(), sourceVersionId: text.optional(), sourceCardId: text.optional() }),
  summary: text.optional(),
});
export const editorSubmitSchema = z.looseObject({
  sourceCardId: text, sourceVersionId: text, parentVersionId: text.nullish(),
  operationIds: z.array(nonEmptyStringSchema).optional(), tool: text.optional(), summary: text.optional(),
});
export const editorTranslationSchema = z.object({
  targetLanguage: text.optional(), preserveBrandTerms: z.boolean().optional(), items: z.array(fields),
});

const inlineImage = z.union([text, z.looseObject({ bytesBase64: text.optional(), dataUrl: text.optional(), base64: text.optional() })]);
const videoImages = z.array(inlineImage).min(1).max(5);
const references = { productCardId: text.nullish(), creatorId: text.nullish(), hookId: text.nullish() };
export const SUITE_AI_WRITE_IMAGE_BYTES = 2 * 1024 * 1024;
export const suiteAiWriteSchema = z.object({
  suiteId: text.optional(), inputImageIds: z.array(nonEmptyStringSchema).min(1).max(6).optional(),
  images: z.array(inlineImage).min(1).max(6).optional(), productCardId: text.nullish(),
  platform: text.max(160).optional(), outputLanguage: text.max(80).optional(),
  language: text.max(80).optional(), draftText: text.max(4000).optional(),
});
export type SuiteAiWriteInput = z.infer<typeof suiteAiWriteSchema>;

export const videoScriptSchema = z.looseObject({
  creationMode: z.enum(["viral_type", "custom_script"]), viralTypes: fields.nullish(),
  customScript: text.nullish(), customScriptCount: z.int().nullish(),
});
export const videoBatchSchema = videoScriptSchema.extend({
  ...references, productImages: videoImages.optional(), images: videoImages.optional(),
  market: text, language: text, platformRatio: text, sellingPoints: text.nullish(), resolution: text,
  durationSeconds: z.number(), needPostCopy: z.boolean(),
});
export const videoAiWriteSchema = z.looseObject({
  ...references, images: videoImages.optional(), inputImageIds: ids.nullish(), suiteId: text.optional(),
  draftText: text.nullish(), market: text.nullish(), language: text.nullish(), platformRatio: text.nullish(),
});
export const videoRegenerateSchema = z.object({ videoPrompt: nonEmptyStringSchema });
export const videoVersionSchema = z.object({ versionId: text });
export const creatorUploadSchema = z.object({ name: text.nullish(), bytesBase64: nonEmptyStringSchema });
export const systemCreatorSchema = creatorUploadSchema.extend({
  name: nonEmptyStringSchema, regionKeys: z.array(z.enum(Object.keys(VIRAL_MARKETS))).min(1), profileSummary: nonEmptyStringSchema,
});
export const creatorGenerationSchema = z.object({
  ...Object.fromEntries(Object.entries(VIRAL_CREATOR_ATTRIBUTES).map(([name, options]) => [name, z.enum(Object.keys(options))])),
  market: z.enum(Object.keys(VIRAL_MARKETS)).optional(), appearanceDetail: text.optional(),
});
export const hookSchema = z.looseObject({
  ...hookMetadataPatchSchema.shape,
  name: nonEmptyStringSchema, intro: nonEmptyStringSchema, categoryCode: z.enum(Object.keys(VIRAL_HOOK_CATEGORIES)),
  sortOrder: z.int().nullish(), videoSourceKind: z.enum(["external_url", "upload"]),
  videoObjectKey: text.nullish(), coverObjectKey: text.nullish(), externalVideoUrl: text.nullish(), externalCoverUrl: text.nullish(),
  durationSeconds: z.number().nullish(),
});
export const hookPatchSchema = hookSchema.partial();
export const creatorQuerySchema = z.object({
  scope: z.enum(["system", "mine"]).optional(), market: text.optional(), cursor: text.optional(), limit: text.optional(),
});
export const hookQuerySchema = hookMetadataFiltersSchema.extend({
  category: text.optional(), cursor: text.optional(), limit: text.optional(),
});
export const suiteParamsSchema = z.object({ suiteId: uuid });
export const taskParamsSchema = z.object({ taskId: uuid });
