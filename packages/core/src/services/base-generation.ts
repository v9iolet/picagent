import { randomUUID } from "node:crypto";
import { fail, errorMessages } from "../api-errors.js";
import { ok, asRecord } from "../api-response.js";
import { processGeneratedImage } from "../image.js";
import { renderPromptTemplate, validateDynamicInput } from "../prompt-library.js";
import { observedPromptLoad } from "./prompt-load.js";
import type { BaseImageVersion, GenerationAttempt, SuiteRepository } from "../types.js";
import type { StudioDependencies } from "../app-dependencies.js";
import type { createModelResolvers } from "./model-resolvers.js";
import type { QueueJob } from "../queue/runtime.js";
import { retryImageRequest, studioJob, submit, type StudioJobs } from "../queue/studio-jobs.js";

export function versionView(version: BaseImageVersion) {
  return {
    id: version.id,
    attemptId: version.attemptId,
    versionNumber: version.versionNumber,
    width: version.width,
    height: version.height,
    mimeType: version.mimeType,
    sha256: version.sha256,
    createdAt: version.createdAt,
    previewUrl: `/api/suites/${version.suiteId}/input-images/${version.inputImageId}/base-versions/${version.id}/preview`,
  };
}
export function attemptView(attempt: GenerationAttempt) {
  return {
    id: attempt.id,
    versionNumber: attempt.versionNumber,
    status: attempt.status,
    model: attempt.model,
    channel: attempt.channel,
    templateVersionId: attempt.promptTemplateVersionId,
    errorCode: attempt.errorCode,
    errorMessage: attempt.errorMessage,
    createdAt: attempt.createdAt,
    completedAt: attempt.completedAt,
  };
}

async function withTimeout<T>(promise: Promise<T>, milliseconds: number, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(code)), milliseconds); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createBaseGeneration(deps: StudioDependencies, jobs: StudioJobs, resolveImage: ReturnType<typeof createModelResolvers>["resolveImage"]) {
  jobs.register("base-refine", async ({ suiteId, jobId, versionId: inputImageId }, { last }) => {
    if (!suiteId || !inputImageId || !jobId || !await deps.repository.getSuite(suiteId)) throw new Error("INVALID_SUITE_ID");
    const attempt = (await deps.repository.listGenerationAttempts(suiteId, inputImageId)).find(a => a.id === jobId);
    if (!attempt || attempt.status !== "running") return;
    try {
      const image = await deps.repository.getInputImage(suiteId, inputImageId);
      const { provider } = await resolveImage(attempt.channel ? { channelId: attempt.channel.channelId, modelId: attempt.model } : undefined);
      if (!image || !provider) {
        const code = image ? "IMAGE_PROVIDER_NOT_CONFIGURED" : "INPUT_OBJECT_NOT_FOUND";
        await deps.repository.failBaseGeneration(attempt.id, code, errorMessages[code], new Date().toISOString());
        return;
      }
      let source;
      try {
        const generationInputKey = `suites/${suiteId}/inputs/${inputImageId}/generation-input.jpg`;
        source = await withTimeout(deps.storage.get(generationInputKey), 60_000, "OBJECT_READ_TIMEOUT");
        if (!source) source = await withTimeout(deps.storage.get(image.originalObjectKey), 60_000, "OBJECT_READ_TIMEOUT");
      } catch (error) {
        if (error instanceof Error && error.message === "OBJECT_NOT_FOUND") {
          try { source = await withTimeout(deps.storage.get(image.originalObjectKey), 60_000, "OBJECT_READ_TIMEOUT"); }
          catch (fallbackError) {
            const code = fallbackError instanceof Error && fallbackError.message === "OBJECT_NOT_FOUND" ? "INPUT_OBJECT_NOT_FOUND" : "INPUT_OBJECT_READ_FAILED";
            await deps.repository.failBaseGeneration(attempt.id, code, errorMessages[code], new Date().toISOString());
            return;
          }
        } else {
          const code = "INPUT_OBJECT_READ_FAILED";
          await deps.repository.failBaseGeneration(attempt.id, code, errorMessages[code], new Date().toISOString());
          return;
        }
      }
      if (!source) {
        await deps.repository.failBaseGeneration(attempt.id, "INPUT_OBJECT_NOT_FOUND", errorMessages.INPUT_OBJECT_NOT_FOUND, new Date().toISOString());
        return;
      }
      let generated;
      try {
        generated = await provider.edit({
          requestId: attempt.id,
          flow: "base-image-refinement",
          endpoint: "/v1/images/edits",
          image: source.bytes,
          imageMimeType: source.contentType,
          imageFilename: source.key.endsWith("generation-input.jpg") ? "generation-input.jpg" : image.originalFilename,
          model: attempt.model,
          prompt: attempt.prompt,
          size: "1K",
          quality: "medium",
          n: 1,
          responseFormat: "b64_json",
        });
      } catch (error) {
        if (retryImageRequest(error, last)) throw error;
        const code = error instanceof Error && ["IMAGE_PROVIDER_TIMEOUT", "IMAGE_TOO_MANY_PENDING_TASKS"].includes(error.message)
          ? error.message : "IMAGE_PROVIDER_FAILED";
        await deps.repository.failBaseGeneration(attempt.id, code, errorMessages[code], new Date().toISOString());
        return;
      }
      let processed;
      try {
        processed = await processGeneratedImage(generated.bytes);
      } catch {
        await deps.repository.failBaseGeneration(attempt.id, "INVALID_GENERATED_IMAGE", errorMessages.INVALID_GENERATED_IMAGE, new Date().toISOString());
        return;
      }
      const objectKey = `suites/${suiteId}/inputs/${inputImageId}/base/${attempt.baseVersionId}/final.png`;
      try {
        await deps.storage.put({ key: objectKey, bytes: processed.bytes, contentType: processed.mimeType });
      } catch {
        await deps.repository.failBaseGeneration(attempt.id, "STORAGE_WRITE_FAILED", errorMessages.STORAGE_WRITE_FAILED, new Date().toISOString());
        return;
      }
      try {
        await deps.repository.completeBaseGeneration({
          attemptId: attempt.id,
          objectKey,
          sha256: processed.sha256,
          width: processed.width,
          height: processed.height,
          mimeType: processed.mimeType,
          completedAt: new Date().toISOString(),
        });
      } catch {
        await deps.storage.delete(objectKey).catch(() => undefined);
        await deps.repository.failBaseGeneration(attempt.id, "GENERATION_PERSIST_FAILED", errorMessages.GENERATION_PERSIST_FAILED, new Date().toISOString()).catch(() => undefined);
      }
    } catch (error) {
      if (retryImageRequest(error, last)) throw error;
      await deps.repository.failBaseGeneration(attempt.id, "GENERATION_PERSIST_FAILED", errorMessages.GENERATION_PERSIST_FAILED, new Date().toISOString());
      throw error;
    }
  }, "image-gen");

  return async (params: { suiteId: string; inputImageId: string }, idempotencyKey: string, requestBody: unknown, children?: QueueJob[]) => {
    const { suiteId, inputImageId } = params;
    if (!deps.promptRepository) return fail("PROMPT_REPOSITORY_NOT_CONFIGURED", 503);
    const body = asRecord(requestBody);
    const templateVersionId = typeof body.templateVersionId === "string" ? body.templateVersionId : "";
    if (!templateVersionId) return fail("PROMPT_TEMPLATE_REQUIRED");
    const template = await observedPromptLoad(deps.promptRepository, templateVersionId, "base_refine");
    if (!template) return fail("PROMPT_TEMPLATE_NOT_FOUND", 404);
    const validatedInput = validateDynamicInput(template.inputSchema, body.dynamicInput);
    if (!validatedInput.ok) return fail("PROMPT_INPUT_INVALID", 400, validatedInput.message);
    const prompt = renderPromptTemplate(template, validatedInput.value);
    const image = await deps.repository.getInputImage(suiteId, inputImageId);
    if (!image) return fail("INVALID_INPUT_IMAGE", 404);
    const { provider, model, channel } = await resolveImage();
    if (deps.modelSettings && !provider) {
      const previous = (await deps.repository.listGenerationAttempts(suiteId, inputImageId)).find((attempt) => attempt.idempotencyKey === idempotencyKey);
      if (!previous) return fail("IMAGE_PROVIDER_NOT_CONFIGURED", 503);
      const version = await deps.repository.getBaseImageVersion(suiteId, inputImageId, previous.baseVersionId);
      return ok({ attempt: attemptView(previous), version: version ? versionView(version) : null }, previous.status === "running" ? 202 : 200);
    }
    const createdAt = new Date().toISOString();
    let reservation: Awaited<ReturnType<SuiteRepository["beginBaseGeneration"]>>;
    try {
      reservation = await deps.repository.beginBaseGeneration({
        id: randomUUID(),
        suiteId,
        inputImageId,
        baseVersionId: randomUUID(),
        idempotencyKey,
        model,
        channel,
        endpoint: "/v1/images/edits",
        prompt,
        promptTemplateVersionId: templateVersionId,
        dynamicInput: validatedInput.value,
        size: "1K",
        quality: "medium",
        n: 1,
        responseFormat: "b64_json",
        createdAt,
      });
    } catch (error) {
      if (error instanceof Error && error.message === "BASE_GENERATION_IN_PROGRESS") return fail(error.message, 409);
      throw error;
    }
    if (reservation.duplicate) {
      // Reconstruct a Flow if a worker was stopped after reserving some children.
      if (children && reservation.attempt.status === "running")
        children.push(studioJob("image-gen", "base-refine", reservation.attempt.id, suiteId, inputImageId));
      return ok({ attempt: attemptView(reservation.attempt), version: reservation.existingVersion ? versionView(reservation.existingVersion) : null }, reservation.attempt.status === "running" ? 202 : 200);
    }
    if (!provider) {
      await deps.repository.failBaseGeneration(reservation.attempt.id, "IMAGE_PROVIDER_NOT_CONFIGURED", errorMessages.IMAGE_PROVIDER_NOT_CONFIGURED, new Date().toISOString());
      return fail("IMAGE_PROVIDER_NOT_CONFIGURED", 503);
    }
    const job = studioJob("image-gen", "base-refine", reservation.attempt.id, suiteId, inputImageId);
    if (children) children.push(job);
    else {
      try {
        await submit(jobs.queue, job);
      } catch (error) {
        await deps.repository.failBaseGeneration(reservation.attempt.id, "GENERATION_INTERRUPTED", "精修任务入队失败", new Date().toISOString());
        throw error;
      }
    }
    return ok({ attempt: attemptView(reservation.attempt), version: null }, 202);
  };
}
