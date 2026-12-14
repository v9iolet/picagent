import { getCurrentActor } from "@picagent/core/auth/request-actor";
import { canvasExcludedBatch } from "@picagent/shared/canvas-origin";
import { fail } from "@picagent/core/api-errors";
import { ok, asRecord, type AppResponse } from "@picagent/core/api-response";
import { randomUUID } from "node:crypto";
import type { ReverseReference, ReversePromptVersion } from "@picagent/core/types";
import type { FastifyInstance } from "fastify";
import { keyed, respondKeyed, respond, type CreationContext } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";

export function registerReverseRoutes(app: FastifyInstance, { deps, reverseRepository }: StudioServices) {
  const previewReverseReference = async (
    planId: string, referenceId: string, kind: "original" | "thumbnail" = "thumbnail",
  ): Promise<AppResponse> => {
    const plan = await reverseRepository.getPlan(planId);
    const ref = plan?.references.find((item) => item.id === referenceId);
    if (!ref) return fail("REVERSE_REFERENCE_NOT_FOUND", 404);
    const object = await deps.storage.get(kind === "original" ? ref.objectKey : ref.thumbnailObjectKey);
    if (!object) return fail("OBJECT_NOT_FOUND", 404);
    return { ...ok({ contentType: object.contentType }), headers: { "content-type": object.contentType }, raw: object.bytes };
  };

  const readOnly = async ({ params }: CreationContext) =>
    getCurrentActor().kind === "user" && params.planId && !await reverseRepository.getPlan(params.planId)
      ? fail("INVALID_REVERSE_PLAN", 404) : fail("REVERSE_PLAN_READ_ONLY", 410);
  app.post("/api/reverse-plans", respond(readOnly));
  app.patch("/api/reverse-plans/:planId", respond(readOnly));
  app.post("/api/reverse-plans/:planId/references", respond(readOnly));
  app.patch("/api/reverse-plans/:planId/references/:referenceId", respond(readOnly));
  app.delete("/api/reverse-plans/:planId/references/:referenceId", respond(readOnly));
  app.post("/api/reverse-plans/:planId/references/:referenceId/run", respond(readOnly));
  app.post("/api/reverse-plans/:planId/references/:referenceId/retry", respond(readOnly));
  app.post("/api/reverse-plans/:planId/attempts", respond(readOnly));
  app.patch("/api/reverse-plans/:planId/references/:referenceId/prompt", respond(readOnly));

  app.get("/api/reverse-plans", respond(async () => ok(await reverseRepository.listPlans())));

  app.get("/api/reverse-plans/:planId", respond(async ({ params }) => {
    const plan = await reverseRepository.getPlan(params.planId);
    return plan ? ok(plan) : fail("INVALID_REVERSE_PLAN", 404);
  }));

  app.get("/api/reverse-plans/:planId/attempts/:attemptId", respond(async ({ params }) => {
    const plan = await reverseRepository.getPlan(params.planId);
    if (!plan) return fail("INVALID_REVERSE_PLAN", 404);
    const found = plan.references.flatMap((item) => item.attempts).find((item) => item.id === params.attemptId);
    return found ? ok(found) : fail("REVERSE_REFERENCE_NOT_FOUND", 404);
  }));

  app.post("/api/reverse-plans/:planId/references/:referenceId/asset", respond(async ({ params }) => {
    if (!deps.libraryRepository) return fail("LIBRARY_REPOSITORY_NOT_CONFIGURED", 503);
    const plan = await reverseRepository.getPlan(params.planId);
    if (!plan) return fail("INVALID_REVERSE_PLAN", 404);
    const ref = plan.references.find((item) => item.id === params.referenceId);
    if (!ref) return fail("REVERSE_REFERENCE_NOT_FOUND", 404);
    const prompt = ref.promptVersions.find((item) => item.id === ref.effectivePromptVersionId);
    if (!prompt) return fail("REVERSE_OUTPUT_INVALID");
    const result = await deps.libraryRepository.createReverseReferenceAsset({ title: ref.filename, summary: `${plan.mode === "main" ? "主图" : "详情图"}反推资产，不作为商品事实`, objectKey: ref.objectKey, mimeType: ref.mimeType, promptSnapshot: { prompt: prompt.prompt, promptVersionId: prompt.id }, visualStructure: { mode: plan.mode }, source: { reversePlanId: plan.id, referenceId: ref.id, sha256: ref.sha256, templateVersionId: prompt.templateVersionId, provider: prompt.provider } });
    return ok(result, 201);
  }));

  app.post("/api/reverse-plans/:planId/canvas-imports", keyed(schemas.canvasImportSchema.nullish()), respondKeyed(async ({ params, idempotencyKey, body: requestBody }) => {
    if (!deps.taskRepository) return fail("TASK_REPOSITORY_NOT_CONFIGURED", 503);
    const plan = await reverseRepository.getPlan(params.planId);
    if (!plan) return fail("INVALID_REVERSE_PLAN", 404);
    const items = plan.references.map((reference) => ({ reference, prompt: reference.promptVersions.find((version) => version.id === reference.effectivePromptVersionId) })).filter((item): item is { reference: ReverseReference; prompt: ReversePromptVersion } => Boolean(item.prompt && item.reference.attempts.some((attempt) => attempt.status === "succeeded")));
    const body = asRecord(requestBody, { allowArrays: true });
    let suite = typeof body.targetSuiteId === "string" ? await deps.repository.getSuite(body.targetSuiteId) : null;
    if (typeof body.targetSuiteId === "string" && !suite) return fail("INVALID_SUITE_ID", 404);
    if (!items.length) return fail("REVERSE_CANVAS_NO_RESULTS", 409);
    const label = canvasExcludedBatch(suite?.origin);
    if (label) {
      return fail("INVALID_SUITE_ORIGIN", 400, `${label}不支持导入画布任务`);
    }
    if (!suite) suite = await deps.repository.createSuite(typeof body.name === "string" && body.name.trim() ? body.name.trim() : `爆品图反推 ${new Date().toISOString().slice(0, 10)}`, `${idempotencyKey}:suite`, "canvas");
    const taskGroupId = typeof body.taskGroupId === "string" ? body.taskGroupId : randomUUID();
    const result = await deps.taskRepository.createReverseTasks({ suiteId: suite.id, reversePlanId: plan.id, taskGroupId, mode: plan.mode, idempotencyKey, items: items.map(({ reference, prompt }) => ({ referenceId: reference.id, ordinal: reference.ordinal, filename: reference.filename, promptVersionId: prompt.id, prompt: prompt.prompt })) });
    return ok({ suiteId: suite.id, taskGroupId: result.created[0]?.reverseTaskGroupId ?? taskGroupId, taskIds: result.created.map((task) => task.id), duplicate: result.duplicate }, result.duplicate ? 200 : 201);
  }));

  for (const kind of ["", "original", "thumbnail"] as const) {
    app.get("/api/reverse-plans/:planId/references/:referenceId/preview" + (kind ? "/" + kind : ""), respond(({ params }) => previewReverseReference(params.planId, params.referenceId, kind || "thumbnail")));
  }
}
