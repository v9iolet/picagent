import { productReferences } from "./product-image-role.js";
import { isUuid } from "./http/validators.js";
import { now } from "./api-response.js";
import {
  ListingError, normalizeListingModelOutput, validateContent,
  type ListingJob, type ListingRepository, type ListingVersion,
} from "./listing-copy.js";
import { isTransientError, type QueueRuntime } from "./queue/runtime.js";
import type { LlmClient, PlatformRepository, PromptRepository, StorageAdapter } from "./types.js";

export interface ListingGenerationDependencies {
  jobs: ListingRepository;
  storage: StorageAdapter;
  prompts?: PromptRepository;
  platforms?: PlatformRepository;
  vision: () => Promise<LlmClient | undefined>;
}

export function listingGenerationKey(id: string, revision: number) {
  return `listing-copy:${id}:${revision}`;
}

export function listingOperations(deps: ListingGenerationDependencies) {
  async function saveListingJob(job: ListingJob, old: ListingJob | null) {
    job.revision = (old?.revision ?? 0) + 1;
    job.updatedAt = now();
    if (!(await deps.jobs.save(job, old))) throw new ListingError("LISTING_JOB_CHANGED", 409);
    return job;
  }
  async function loadListingRules(platform: string) {
    const profile = platform && (await deps.platforms?.find(platform));
    if (!profile) throw new ListingError("PLATFORM_NOT_FOUND");
    const rules = profile.listingCopyRules;
    if (
      !rules ||
      !Number.isInteger(rules.titleMaxLength) ||
      rules.titleMaxLength < 1 ||
      !Number.isInteger(rules.maxBulletPoints) ||
      rules.maxBulletPoints < 0 ||
      typeof rules.supportsSearchTerms !== "boolean" ||
      !Array.isArray(rules.forbiddenWords) ||
      !rules.forbiddenWords.every((w) => typeof w === "string")
    )
      throw new ListingError("LISTING_RULES_NOT_CONFIGURED");
    return rules;
  }
  function register(queue: QueueRuntime) {
    queue.register("llm-plan", "listing-copy", async (data, attempt) => {
      const { jobId, versionId, requestId } = data;
      if (!isUuid(jobId) || !isUuid(versionId)) throw new ListingError("INVALID_LISTING_JOB");
      const job = await deps.jobs.get(jobId);
      if (!job) throw new ListingError("LISTING_JOB_NOT_FOUND", 404);
      // Redelivery after a commit or a new generation must never append a second version.
      if (job.status !== "running" || listingGenerationKey(job.id, job.revision) !== data.idempotencyKey) return;
      await generateListingVersion(job, versionId, requestId, attempt.last);
    });
  }

  async function generateListingVersion(job: ListingJob, versionId: string, requestId: string, last: boolean) {
    let stage = "准备生成输入";
    try {
      const rules = await loadListingRules(job.platform);
      const listed = (await deps.prompts?.listPublished("listing_copy"))?.find((t) => t.code === "general.listing-copy");
      const template = listed && (await deps.prompts?.getPublishedVersion(listed.templateVersionId, "listing_copy"));
      if (!template) throw new ListingError("LISTING_TEMPLATE_NOT_PUBLISHED");
      const llm = await deps.vision();
      if (!llm) throw new ListingError("LLM_NOT_CONFIGURED");
      const products = productReferences(job.inputImages);
      if (!products.length) throw new ListingError("INPUT_IMAGES_REQUIRED");
      const visionImages = await Promise.all(
        products.map(async (i) => {
          const object = await deps.storage.get(i.originalObjectKey);
          if (!object) throw new ListingError("INPUT_OBJECT_NOT_FOUND");
          return {
            id: i.id,
            sourceKind: "original" as const,
            sourceVersionId: null,
            mimeType: i.mimeType,
            bytes: object.bytes,
          };
        }),
      );
      const input = {
        platform: job.platform,
        target_market: job.targetMarket,
        output_language: job.outputLanguage,
        selling_points: job.input.sellingPoints,
        listing_copy_rules: rules,
        image_ids: visionImages.map((i) => i.id),
      };
      stage = "调用文案模型";
      const output = await llm.generatePlan({
        flow: "listing-copy",
        requestId,
        templateVersionId: template.templateVersionId,
        templateBody: template.body,
        userPromptTemplate: template.userPromptTemplate,
        dynamicInput: input,
        humanInput: {},
        chunks: [],
        inputImageIds: input.image_ids,
        baseVersionIds: [],
        visionImages,
      });
      stage = "校验模型输出";
      const content = validateContent(normalizeListingModelOutput(output, rules), rules);
      const version: ListingVersion = {
        id: versionId,
        versionNumber: job.versions.length + 1,
        content,
        createdAt: now(),
        promptSnapshot: {
          templateVersionId: template.templateVersionId,
          templateCode: template.code,
          templateVersionNo: template.versionNo,
          input: { ...input, images: products.map((i) => ({ id: i.id, sha256: i.sha256 })) },
          model: { name: llm.provider, model: llm.model, isFake: llm.isFake, channel: llm.channel },
        },
      };
      stage = "保存生成结果";
      await saveListingJob({ ...job, status: "succeeded", versions: [...job.versions, version] }, job);
    } catch (e) {
      if (!last && isTransientError(e)) throw e;
      const errorCode = e instanceof ListingError ? e.message : "LISTING_GENERATION_FAILED";
      console.error(`[listing-copy] jobId=${job.id} errorCode=${errorCode} reason=${stage}失败`);
      await saveListingJob({ ...job, status: "failed", errorCode }, job);
      throw e;
    }
  }

  return { saveListingJob, loadListingRules, register };
}
