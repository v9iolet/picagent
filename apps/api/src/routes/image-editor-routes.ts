import { IMAGE_EDITOR_OPERATION_BODY_MAX_BYTES } from "../request-body-limit.js";
import { previewStorageObject } from "@picagent/core/http/binary-response";
import { hasValidUuids } from "@picagent/core/http/validators";
import { fail } from "@picagent/core/api-errors";
import { ok, asRecord, dataOf } from "@picagent/core/api-response";
import type { FastifyInstance } from "fastify";
import { input, keyed, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";

export function registerImageEditorRoutes(app: FastifyInstance, { deps, resolveVision }: StudioServices) {
  const root = "/api/image-editor";
  const session = root + "/sessions/:sessionId";
  const delegate = respond(({ request, headers, body, pathname }) => {
    if (!deps.imageEditorApi) return fail("IMAGE_EDITOR_NOT_CONFIGURED", 503);
    const readOcr = request.method === "GET" && pathname.endsWith("/ocr");
    return deps.imageEditorApi.request(request.method, readOcr ? pathname : request.url, {
      headers, body: readOcr ? request.query : body,
    });
  });
  app.get(root + "/capabilities", delegate);
  app.get(root + "/tasks", delegate);
  app.get(root + "/tasks/:taskId", delegate);
  app.get(root + "/source-cards/:sourceCardId/tasks", delegate);
  app.get(session, { schema: { querystring: schemas.editorSessionSchema } }, delegate);
  app.get(session + "/versions/:versionId/restore-inputs/:key/thumbnail", delegate);
  app.get(session + "/ocr", { schema: { querystring: schemas.editorSessionSchema } }, delegate);
  app.post(session + "/ocr", input(schemas.editorSessionSchema, "SOURCE_VERSION_REQUIRED"), delegate);
  app.post(session + "/operations", {
    bodyLimit: IMAGE_EDITOR_OPERATION_BODY_MAX_BYTES,
    ...input(schemas.editorOperationSchema.partial(), "EDIT_OPERATION_REQUIRED"),
  }, delegate);
  app.delete(session + "/operations/:operationId", delegate);
  app.post(session + "/submit", keyed(schemas.editorSubmitSchema, {
    tool: "INVALID_IMAGE_EDIT_TOOL", operationIds: "INVALID_IMAGE_EDIT_OPERATION_IDS",
  }), delegate);
  app.post(root + "/attempts/:attemptId/retry", keyed(), delegate);
  app.post(root + "/tasks/:taskId/regenerate", keyed(), delegate);
  app.post("/api/image-editor/translate-text", input(schemas.editorTranslationSchema, "TRANSLATE_ITEMS_REQUIRED"), respond(async ({ body: requestBody }) => {
    const body = asRecord(requestBody, { allowArrays: true });
    const targetLanguage = typeof body.targetLanguage === "string" && body.targetLanguage.trim() ? body.targetLanguage.trim() : "英文";
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const items = rawItems
      .map((item, index) => {
        const row = asRecord(item, { allowArrays: true });
        return { id: String(row.id ?? `block-${index + 1}`), text: String(row.text ?? "").trim() };
      })
      .filter((item) => item.text.length > 0);
    if (!items.length) return fail("TRANSLATE_ITEMS_REQUIRED", 400);
    const llmClient = await resolveVision();
    if (!llmClient?.translateTexts) return fail("TRANSLATE_LLM_NOT_CONFIGURED", 503);
    try {
      const translations = await llmClient.translateTexts({
        targetLanguage,
        items,
        preserveBrandTerms: body.preserveBrandTerms !== false,
      });
      return ok({
        targetLanguage,
        translations,
        model: llmClient.model,
        channelName: llmClient.channel?.channelName ?? null,
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : "LLM_FAILED", 502);
    }
  }));

  const preview = respond(async ({ params, pathname }) => {
    const { taskId, versionId } = params;
    const delivery = pathname.endsWith("/delivery");
    if (!hasValidUuids(taskId, versionId)) return fail("INVALID_TASK_VERSION", 404);
    const api = deps.imageEditorApi;
    if (!api) return fail("IMAGE_EDITOR_NOT_CONFIGURED", 503);
    if (api.getVersion) {
      const version = await api.getVersion(taskId, versionId);
      if (!version) return fail("NOT_FOUND", 404);
      const key = delivery ? version.deliveryObjectKey : version.objectKey;
      if (!key) return fail("NOT_FOUND", 404);
      return previewStorageObject(deps.storage, key, delivery ? {} : { contentType: version.mimeType, missingCode: "NOT_FOUND" });
    }
    // Older injected APIs only expose the task detail endpoint.
    const response = await api.request("GET", "/api/image-editor/tasks/" + taskId);
    const task = dataOf(response) as { versions?: Array<{ id: string; objectKey: string; deliveryObjectKey?: string }> } | null;
    const version = response.status === 200 ? task?.versions?.find((item) => item.id === versionId) : null;
    const key = delivery ? version?.deliveryObjectKey : version?.objectKey;
    return key ? previewStorageObject(deps.storage, key) : fail("NOT_FOUND", 404);
  });
  app.get("/api/image-editor/tasks/:taskId/versions/:versionId/preview", preview);
  app.get("/api/image-editor/tasks/:taskId/versions/:versionId/preview/delivery", preview);

  app.post("/api/image-editor/tasks/:taskId/versions/:versionId/select", input(schemas.versionSelectionSchema, "INVALID_VERSION_SELECTION"), respond(async ({ params, pathname, body, headers }) => {
    if (!deps.imageEditorApi) return fail("IMAGE_EDITOR_NOT_CONFIGURED", 503);
    const requestHeaders = Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => entry[1] !== undefined));
    const response = await deps.imageEditorApi.request("POST", pathname, { body, headers: requestHeaders });
    if (response.status >= 200 && response.status < 300 && asRecord(body, { allowArrays: true }).selection === "final") {
      await deps.libraryRepository?.restoreResource("edit-version:" + params.versionId);
    }
    return response;
  }));
}
