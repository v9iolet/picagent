import * as z from "zod";
import { nonEmptyStringSchema } from "./validation.js";

export const PROMPT_STAGES = [
  "base_refine", "plan", "structure_plan", "category_prompt", "task_image",
  "reverse_prompt", "listing_copy", "replica_prompt", "product_onboarding",
  "suite_domain_rule", "suite_ai_write",
  "aplus_plan", "aplus_module_rule", "aplus_image", "aplus_ai_write",
  "viral_video_script", "viral_video_type_rule", "viral_video_ai_write", "viral_video_creator_prompt",
] as const;

const stage = z.enum(PROMPT_STAGES, "INVALID_PROMPT_STAGE");
const metadata = z.record(z.string(), z.unknown());
export const platformQuerySchema = z.object({});
export const templateParamsSchema = z.object({ versionId: nonEmptyStringSchema });
export const templateCopyQuerySchema = z.object({ stage: stage.optional() });
export const templateListSchema = templateCopyQuerySchema.extend({
  status: z.enum(["published", "draft", "retired", "all"], "INVALID_PROMPT_STATUS").default("published"),
});

const inputField = z.object({
  key: z.string(), label: z.string(), type: z.enum(["text", "textarea", "number", "select"]),
  required: z.boolean(), order: z.number(), defaultValue: z.union([z.string(), z.number()]).optional(),
  options: z.array(z.string()).optional(),
});
export const templatePatchSchema = z.object({
  name: nonEmptyStringSchema.max(200), body: z.string().refine(value => !!value.trim()),
  userPromptTemplate: z.string(), inputSchema: z.array(inputField), outputSchema: metadata, applicability: metadata,
}).partial();
export const templateCreateSchema = templatePatchSchema.required({ name: true, body: true }).extend({
  code: nonEmptyStringSchema.max(160), stage, kind: z.enum(["planner", "direct_generation", "repair"]),
  executionTarget: z.enum(["llm", "image_model"]),
  inputSchema: z.array(inputField).default([]), outputSchema: metadata.default({}), applicability: metadata.default({}),
});
export const ragSearchSchema = z.object({ query: z.string().default("") });

// The library historically floors fractions and lets the repository clamp page sizes.
const page = (fallback: number) => z.string().optional().transform(value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.floor(number) : fallback;
});
export const libraryListSchema = z.object({
  resourceType: z.enum(["prompt_template", "input_image", "base_image", "task_image_version", "process_image", "reverse_reference_asset"]).optional(),
  scope: z.literal("image", "INVALID_LIBRARY_SCOPE").optional(),
  stage: stage.optional(), suiteId: z.string().optional(), query: z.string().optional(),
  status: z.enum(["draft", "published", "archived", "retired"], "INVALID_LIBRARY_STATUS").optional(),
  page: page(1), pageSize: page(24),
});
export const libraryParamsSchema = z.object({ resourceId: z.string().min(1) });
export const libraryStatusSchema = z.object({
  status: z.enum(["draft", "published", "archived"], "INVALID_LIBRARY_STATUS"),
}, "INVALID_LIBRARY_STATUS");
const invalidBatch = "INVALID_LIBRARY_BATCH_DELETE";
export const libraryDeleteSchema = z.object({
  ids: z.array(z.string(invalidBatch).trim().min(1, invalidBatch), invalidBatch)
    .min(1, invalidBatch).max(100, "LIBRARY_BATCH_DELETE_LIMIT"),
}, invalidBatch);
const invalidAsset = "INVALID_REVERSE_REFERENCE_ASSET";
export const libraryAssetSchema = z.object({
  title: z.string(invalidAsset), objectKey: z.string(invalidAsset), mimeType: z.string(invalidAsset),
  promptSnapshot: z.record(z.string(), z.unknown(), invalidAsset),
  suiteId: z.string().nullable().default(null), summary: z.string().default(""),
  visualStructure: metadata.default({}), source: metadata.default({}),
}, invalidAsset);

export const libraryReferenceQuerySchema = z.object({
  targetType: z.enum(["plan", "task"]).optional(), targetId: z.string().optional(),
});
export const libraryReferenceSchema = libraryReferenceQuerySchema.required().extend({
  resourceId: z.string(), createdBy: z.string().nullish(),
});
