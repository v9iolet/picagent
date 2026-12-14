import { randomUUID } from "node:crypto";
import { asRecord, now } from "../api-response.js";
import { errorMessages } from "../api-errors.js";
import type { StudioDependencies } from "../app-dependencies.js";
import { isTransientError } from "../queue/runtime.js";
import { studioJob, submit, type StudioJobs } from "../queue/studio-jobs.js";
import type { LlmClient, ReverseRepository } from "../types.js";
import { llmSource } from "./structure-plan.js";

// The historical HTTP endpoints are read-only. Process only already reserved
// attempts, serially per plan because savePlan replaces the whole aggregate.
export function createReverseGeneration(deps: StudioDependencies, jobs: StudioJobs, repository: ReverseRepository,
  resolveVision: () => Promise<LlmClient | undefined>) {
  jobs.register("reverse-prompt", async ({ jobId }, { last }) => {
    const stored = jobId && await repository.getPlan(jobId);
    if (!stored) throw new Error("INVALID_REVERSE_PLAN");
    const plan = structuredClone(stored);
    for (const ref of plan.references) {
      for (const attempt of ref.attempts) {
        if (attempt.status !== "pending" && attempt.status !== "running") continue;
        try {
          const template = await deps.promptRepository?.getVersion(attempt.templateVersionId);
          if (!template || template.stage !== "reverse_prompt" || template.applicability.targetType !== attempt.mode)
            throw new Error("REVERSE_TEMPLATE_NOT_FOUND");
          const llm = await resolveVision();
          if (!llm) throw new Error("LLM_NOT_CONFIGURED");
          const baseline = plan.references.find(r => r.id === attempt.baselineReferenceId && r.id !== ref.id);
          const visionImages = await Promise.all((baseline ? [ref, baseline] : [ref]).map(async item => {
            const source = await deps.storage.get(item.objectKey);
            if (!source) throw new Error("REVERSE_REFERENCE_NOT_FOUND");
            return { id: item.id, sourceKind: "original" as const, sourceVersionId: null, mimeType: source.contentType, bytes: source.bytes };
          }));
          const rawOutput = await llm.generatePlan({
            requestId: attempt.id, templateVersionId: attempt.templateVersionId, templateBody: template.body,
            userPrompt: template.userPromptTemplate?.replaceAll("{{mode}}", attempt.mode).replaceAll("{{referenceImageId}}", ref.id),
            dynamicInput: { mode: attempt.mode, referenceImageId: ref.id, baselineReferenceId: baseline?.id },
            visionImages, inputImageIds: visionImages.map(i => i.id), baseVersionIds: [], chunks: [], humanInput: {},
          });
          const output = asRecord(rawOutput);
          if (output.schemaVersion !== "reverse-prompt-v1" || output.referenceImageId !== ref.id ||
              typeof output.prompt !== "string" || !output.prompt.trim()) throw new Error("REVERSE_OUTPUT_INVALID");
          const id = randomUUID();
          ref.promptVersions.push({ id, referenceId: ref.id, kind: "model", prompt: output.prompt, rawOutput,
            templateVersionId: attempt.templateVersionId, mode: attempt.mode, provider: llmSource(llm), createdAt: now() });
          ref.effectivePromptVersionId = id;
          Object.assign(attempt, { status: "succeeded", promptVersionId: id, rawOutput, errorCode: null, errorMessage: null });
        } catch (error) {
          if (!last && isTransientError(error)) throw error;
          const code = error instanceof Error && Object.hasOwn(errorMessages, error.message) ? error.message : "LLM_PROVIDER_FAILED";
          Object.assign(attempt, { status: "failed", errorCode: code, errorMessage: errorMessages[code] });
        }
        plan.updatedAt = attempt.completedAt = now();
        await repository.savePlan(plan);
      }
    }
  });
  return (planId: string) => submit(jobs.queue, studioJob("llm-plan", "reverse-prompt", planId));
}
