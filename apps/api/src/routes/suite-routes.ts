import { suiteAiWrite } from "@picagent/core/services/suite-ai-write";
import { SUITE_AI_WRITE_BODY_MAX_BYTES } from "../request-body-limit.js";
import { attemptView, versionView } from "@picagent/core/services/base-generation";
import { canvasExcludedBatch } from "@picagent/shared/canvas-origin";
import { previewStorageObject } from "@picagent/core/http/binary-response";
import { taskVersionView } from "@picagent/core/suite-views";
import { fail } from "@picagent/core/api-errors";
import { ok, asRecord, type AppResponse } from "@picagent/core/api-response";
import { randomUUID } from "node:crypto";
import { processImage } from "@picagent/core/image";
import type { InputImage, SuiteAggregate, UploadFile } from "@picagent/core/types";
import type { FastifyInstance } from "fastify";
import { input, keyed, respondKeyed, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";

export function createSuiteUpload({ deps }: StudioServices) {
  const uploadIdempotency = new Map<string, InputImage>();
  const upload = async (suiteId: string, file: UploadFile): Promise<AppResponse> => {
    const suite = await deps.repository.getSuite(suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    if (suite.origin === "viral_video") return fail("INVALID_SUITE_ORIGIN", 400);
    if (suite.origin === "aplus") return fail("INPUT_IMAGE_HAS_HISTORY", 409);
    if (file.idempotencyKey && uploadIdempotency.has(`${suiteId}:${file.idempotencyKey}`)) return ok(uploadIdempotency.get(`${suiteId}:${file.idempotencyKey}`)!, 201);
    const images = await deps.repository.getInputImages(suiteId);
    if (images.length >= 6 && !file.idempotencyKey) return fail("TOO_MANY_IMAGES", 400);
    const ordinal = file.ordinal ?? (images.length ? Math.max(...images.map((image) => image.ordinal)) + 1 : 1);
    if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 6) return fail("INVALID_ORDINAL");
    let processed;
    try { processed = await processImage(file.bytes, file.mimeType); } catch (error) { return fail(error instanceof Error ? error.message : "INVALID_IMAGE"); }
    if (await deps.repository.hasInputImageHash(suiteId, processed.sha256)) return fail("DUPLICATE_IMAGE", 409);
    const inputId = randomUUID();
    const originalObjectKey = `suites/${suiteId}/inputs/${inputId}/original`;
    const thumbnailObjectKey = `suites/${suiteId}/inputs/${inputId}/thumbnail`;
    const generationInputObjectKey = `suites/${suiteId}/inputs/${inputId}/generation-input.jpg`;
    try {
      await deps.storage.put({ key: originalObjectKey, bytes: file.bytes, contentType: processed.mimeType });
      await deps.storage.put({ key: thumbnailObjectKey, bytes: processed.thumbnail, contentType: "image/jpeg" });
      await deps.storage.put({ key: generationInputObjectKey, bytes: processed.generationInput, contentType: "image/jpeg" });
      const createdAt = new Date().toISOString();
      const image = await deps.repository.createInputImage({ id: inputId, suiteId, ordinal, originalObjectKey, thumbnailObjectKey, sha256: processed.sha256, width: processed.width, height: processed.height, mimeType: processed.mimeType, originalFilename: file.filename, currentBaseVersionId: null, createdAt }, file.idempotencyKey);
      if (file.idempotencyKey) uploadIdempotency.set(`${suiteId}:${file.idempotencyKey}`, image);
      return ok(image, 201);
    } catch (error) {
      await deps.storage.delete(originalObjectKey).catch(() => undefined);
      await deps.storage.delete(thumbnailObjectKey).catch(() => undefined);
      await deps.storage.delete(generationInputObjectKey).catch(() => undefined);
      const code = error instanceof Error ? error.message : "UPLOAD_FAILED";
      return fail(code, code === "DUPLICATE_ORDINAL" || code === "DUPLICATE_IMAGE" ? 409 : 500);
    }
  };

  return upload;
}

export function registerSuiteRoutes(app: FastifyInstance, services: StudioServices) {
  const { deps, pipeline, baseGeneration, viralVideoRepository } = services;
  app.post("/api/suites/ai-write", {
    bodyLimit: SUITE_AI_WRITE_BODY_MAX_BYTES, ...input(schemas.suiteAiWriteSchema),
  }, respond(({ body }) => suiteAiWrite(services, body as schemas.SuiteAiWriteInput)));

  const preview = async (suiteId: string, imageId: string, kind: "original" | "thumbnail") => {
    if (!await deps.repository.getSuite(suiteId)) return fail("INVALID_SUITE_ID", 404);
    const image = await deps.repository.getInputImage(suiteId, imageId);
    if (!image) return fail("INVALID_INPUT_IMAGE", 404);
    return previewStorageObject(deps.storage, kind === "original" ? image.originalObjectKey : image.thumbnailObjectKey);
  };

  const previewBaseVersion = async (suiteId: string, imageId: string, versionId: string) => {
    if (!await deps.repository.getSuite(suiteId)) return fail("INVALID_SUITE_ID", 404);
    const version = await deps.repository.getBaseImageVersion(suiteId, imageId, versionId);
    if (!version) return fail("INVALID_BASE_VERSION", 404);
    return previewStorageObject(deps.storage, version.objectKey);
  };

  app.post("/api/suites/one-click-generate", keyed(schemas.suitePipelineSchema), respond(({ idempotencyKey, body: requestBody }) => pipeline.startRun(idempotencyKey, requestBody)));

  app.post("/api/suites/:suiteId/pipeline", keyed(schemas.suitePipelineSchema), respond(async ({ params, idempotencyKey, body: requestBody }) => {
    return pipeline.startRun(idempotencyKey, {
      ...asRecord(requestBody),
      suiteId: params.suiteId,
    });
  }));

  app.post("/api/suites/:suiteId/one-click-generate/resume", keyed(schemas.suiteResumeSchema), respond(({ params, idempotencyKey, body: requestBody }) => pipeline.resumeRun(params.suiteId, idempotencyKey, requestBody)));

  app.get("/api/suites/:suiteId/studio-state", respond(({ params }) => pipeline.getStudioState(params.suiteId)));

  app.get("/api/suites/feed", respond(({ query }) => pipeline.getFeed(query.toString())));

  app.post("/api/suites", input(schemas.suiteCreateSchema, { origin: "INVALID_SUITE_ORIGIN", cloneFrom: "INVALID_REQUEST_BODY", _: "EMPTY_NAME" }), respond(async ({ idempotencyKey, body: requestBody }) => {
    const body = asRecord(requestBody, { allowArrays: true });
    const name = "name" in body ? String(body.name).trim() : "";
    if (!name) return fail("EMPTY_NAME");
    if (body.origin !== undefined && body.origin !== "suite_studio" && body.origin !== "canvas") {
      return fail("INVALID_SUITE_ORIGIN", 400);
    }
    const clone = (requestBody as { cloneFrom?: { suiteId: string; imageIds: string[] } }).cloneFrom;
    if (clone) {
      if (body.origin === "canvas") return fail("INVALID_SUITE_ORIGIN");
      return pipeline.cloneDraft(name, clone.suiteId, clone.imageIds, idempotencyKey);
    }
    const origin = body.origin === "canvas" ? "canvas" : "suite_studio";
    return ok(await deps.repository.createSuite(name, idempotencyKey, origin), 201);
  }));

  app.get("/api/suites/:suiteId/video-cover", respond(async ({ params }) => {
    const suite = await deps.repository.getSuite(params.suiteId);
    if (suite?.origin !== "viral_video") return fail("INVALID_SUITE_ID", 404);
    const { coverKey } = await viralVideoRepository.getFeedSummary(suite.id);
    return coverKey ? previewStorageObject(deps.storage, coverKey) : fail("OBJECT_NOT_FOUND", 404);
  }));

  app.get("/api/suites", respond(async ({ query }) => {
    const canvasOnly = query.get("view") === "canvas";
    const suites = await deps.repository.listSuites();
    const visibleSuites = canvasOnly ? suites.filter(({ origin }) => !canvasExcludedBatch(origin)) : suites;
    const enriched = await Promise.all(visibleSuites.map(async (suite) => {
      const [inputImages, tasks] = await Promise.all([
        deps.repository.getInputImages(suite.id),
        deps.taskRepository ? deps.taskRepository.listTasks(suite.id) : Promise.resolve([]),
      ]);
      const activeTasks = tasks.filter((task) => task.status !== "archived");
      let coverPreviewUrl: string | null = null;
      if (deps.taskRepository && activeTasks.length) {
        const ordered = [...activeTasks].sort((a, b) => (a.imageType === b.imageType ? a.ordinal - b.ordinal : a.imageType === "main" ? -1 : 1));
        for (const task of ordered) {
          const history = await deps.taskRepository.listTaskVersions(task.id);
          const chosen = history.versions.find((v) => v.isFinal) ?? history.versions.find((v) => v.isCurrent) ?? history.versions[0];
          if (chosen) {
            coverPreviewUrl = taskVersionView(chosen).previewUrl;
            break;
          }
        }
      }
      if (!coverPreviewUrl && inputImages.length) {
        const firstWithBase = inputImages.find((img) => img.currentBaseVersionId);
        coverPreviewUrl = firstWithBase
          ? `/api/suites/${suite.id}/input-images/${firstWithBase.id}/base-versions/${firstWithBase.currentBaseVersionId}/preview`
          : inputImages[0].thumbnailPreviewUrl;
      }
      return {
        ...suite,
        coverPreviewUrl,
        inputImageCount: inputImages.length,
        taskCount: activeTasks.length,
        isDemo: suite.name.includes("演示") || suite.name.includes("Demo"),
      };
    }));
    return ok(canvasOnly ? enriched.filter((suite) => suite.origin === "canvas" || suite.taskCount > 0) : enriched);
  }));


  app.delete("/api/suites/:suiteId/input-images/:inputImageId", respond(async ({ params }) => {
    const { suiteId, inputImageId } = params;
    const suite = await deps.repository.getSuite(suiteId);
    if (suite?.origin === "viral_video") return fail("INVALID_SUITE_ORIGIN", 400);
    const image = await deps.repository.getInputImage(suiteId, inputImageId);
    if (!image) return fail("INVALID_INPUT_IMAGE", 404);
    if (suite?.origin === "aplus") return fail("INPUT_IMAGE_HAS_HISTORY", 409);
    try {
      const removed = await deps.repository.removeInputImage(suiteId, inputImageId);
      if (!removed) return fail("INVALID_INPUT_IMAGE", 404);
      await deps.storage.delete(removed.originalObjectKey).catch(() => undefined);
      await deps.storage.delete(removed.thumbnailObjectKey).catch(() => undefined);
      await deps.storage.delete(`suites/${suiteId}/inputs/${inputImageId}/generation-input.jpg`).catch(() => undefined);
      return ok({ id: inputImageId });
    } catch (error) {
      const code = error instanceof Error ? error.message : "INPUT_IMAGE_HAS_HISTORY";
      return fail(code, code === "INPUT_IMAGE_HAS_HISTORY" ? 409 : 500);
    }
  }));

  app.post("/api/suites/:suiteId/input-images/:inputImageId/base-generation", keyed(schemas.templateInputSchema), respondKeyed(async ({ params, idempotencyKey, body: requestBody }) => {
    return baseGeneration({ suiteId: params.suiteId, inputImageId: params.inputImageId }, idempotencyKey, requestBody);
  }));

  app.get("/api/suites/:suiteId/input-images/:inputImageId/base-versions", respond(async ({ params }) => {
    const { suiteId, inputImageId } = params;
    const image = await deps.repository.getInputImage(suiteId, inputImageId);
    if (!image) return fail("INVALID_INPUT_IMAGE", 404);
    const [versions, attempts] = await Promise.all([
      deps.repository.listBaseImageVersions(suiteId, inputImageId),
      deps.repository.listGenerationAttempts(suiteId, inputImageId),
    ]);
    return ok({ currentVersionId: image.currentBaseVersionId, versions: versions.map(versionView), attempts: attempts.map(attemptView) });
  }));

  app.post("/api/suites/:suiteId/input-images/:inputImageId/base-versions/:versionId/select", respond(async ({ params }) => {
    const selected = await deps.repository.selectBaseImageVersion(params.suiteId, params.inputImageId, params.versionId);
    return selected ? ok(versionView(selected)) : fail("INVALID_BASE_VERSION", 404);
  }));

  app.get("/api/suites/:suiteId", respond(async ({ params }) => {
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    const inputImages = await deps.repository.getInputImages(suite.id);
    return ok({ ...suite, inputImages } satisfies SuiteAggregate);
  }));

  app.patch("/api/suites/:suiteId", input(schemas.suiteNameSchema, "EMPTY_NAME"), respond(async ({ params, body: requestBody }) => {
    const body = asRecord(requestBody, { allowArrays: true });
    const name = "name" in body ? String(body.name).trim() : "";
    if (!name) return fail("EMPTY_NAME");
    if (!deps.repository.renameSuite) return fail("NOT_FOUND", 404);
    const updated = await deps.repository.renameSuite(params.suiteId, name);
    return updated ? ok(updated) : fail("INVALID_SUITE_ID", 404);
  }));

  app.delete("/api/suites/:suiteId", respond(async ({ params }) => {
    if (!deps.repository.deleteSuite) return fail("NOT_FOUND", 404);
    const deleted = await deps.repository.deleteSuite(params.suiteId);
    return deleted ? ok(deleted) : fail("INVALID_SUITE_ID", 404);
  }));

  app.get("/api/suites/:suiteId/input-images/:imageId/original", respond(({ params }) => preview(params.suiteId, params.imageId, "original")));
  for (const kind of ["original", "thumbnail"] as const) {
    app.get("/api/suites/:suiteId/input-images/:imageId/preview/" + kind, respond(({ params }) => preview(params.suiteId, params.imageId, kind)));
  }

  app.get("/api/suites/:suiteId/input-images/:imageId/base-versions/:versionId/preview", respond(({ params }) => previewBaseVersion(params.suiteId, params.imageId, params.versionId)));
}
