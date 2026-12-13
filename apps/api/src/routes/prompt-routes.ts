import { createHash, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { requireAdminActor } from "@picagent/core/auth/request-actor";
import { fail } from "@picagent/core/api-errors";
import { PromptContractError, ViralPromptContractError, withPromptTemplateUsage } from "@picagent/core/prompt-library";
import { failObservation, finishObservation, startTool } from "@picagent/core/observability";
import {
  ragSearchSchema, templateParamsSchema as params, templateCopyQuerySchema,
  templateCreateSchema, templateListSchema, templatePatchSchema,
} from "@picagent/shared/resource-schemas";
import { sendResource } from "../http/resource-response.js";

export const registerPromptRoutes: FastifyPluginAsyncZod<Pick<StudioDependencies, "promptRepository" | "ragClient">> =
async (app, { promptRepository: repo, ragClient }) => {
  const base = "/api/prompt-templates";
  const item = base + "/:versionId";
  app.addHook("onRequest", async (req, reply) => {
    requireAdminActor();
    if (!repo && req.routeOptions.url?.startsWith(base)) {
      if (req.method === "GET" && req.routeOptions.url === base) return reply.send({ data: [], requestId: req.id });
      return sendResource(reply, fail("PROMPT_REPOSITORY_NOT_CONFIGURED", 503));
    }
  });
  app.setErrorHandler((error, _req, reply) => {
    if (!(error instanceof PromptContractError)) throw error;
    const message = error instanceof ViralPromptContractError ? error.message : "模板内容与执行阶段的要求不符，请检查模板编码、输入字段和输出格式";
    return sendResource(reply, fail("INVALID_PROMPT_TEMPLATE_CONTRACT", 400, message));
  });
  app.get(base, { schema: { querystring: templateListSchema } }, async req => {
    const { stage, status } = req.query;
    const listed = status === "published" || !repo!.listTemplates
      ? await repo!.listPublished(stage) : await repo!.listTemplates({ stage, status });
    return { data: listed.map(version => withPromptTemplateUsage(version)), requestId: req.id };
  });
  app.post(base, { schema: { body: templateCreateSchema } }, async (req, reply) => {
    const templateVersionId = randomUUID();
    const [draft] = await repo!.importRecords([{
      ...req.body, templateId: randomUUID(), templateVersionId,
      // Imports refresh drafts with the same source identity. A new request must never reset manual edits.
      sourceFile: "studio", sourceHeading: templateVersionId,
      sourceSha256: createHash("sha256").update(JSON.stringify(req.body)).digest("hex"),
    }]);
    if (draft.templateVersionId !== templateVersionId || draft.status !== "draft") return sendResource(reply, fail("PROMPT_VERSION_EXISTS", 409, "相同内容的模板版本已存在"));
    return reply.code(201).send({ data: withPromptTemplateUsage(draft), requestId: req.id });
  });
  app.get(item + "/versions", { schema: { params } }, async req => ({
    data: (await repo!.listVersions(req.params.versionId)).map(version => withPromptTemplateUsage(version)),
    requestId: req.id,
  }));
  app.get(item, { schema: { params } }, async (req, reply) => {
    const version = await repo!.getVersion(req.params.versionId);
    if (!version) return sendResource(reply, fail("PROMPT_TEMPLATE_NOT_FOUND", 404));
    return { data: withPromptTemplateUsage(version), requestId: req.id };
  });
  app.patch(item, { schema: { params, body: templatePatchSchema } }, async (req, reply) => {
    const updated = await repo!.updateDraft(req.params.versionId, req.body);
    if (!updated) return sendResource(reply, fail("PROMPT_DRAFT_NOT_FOUND", 404));
    return { data: withPromptTemplateUsage(updated), requestId: req.id };
  });
  for (const [action, operation] of [
    ["copy", "copyVersion"], ["publish", "publishVersion"], ["retire", "retireVersion"],
  ] as const) {
    app.post(item + "/" + action, { schema: { params } }, async (req, reply) => {
      const version = await repo![operation](req.params.versionId);
      if (!version) return sendResource(reply, fail("PROMPT_TEMPLATE_NOT_FOUND", 404));
      return reply.code(action === "copy" ? 201 : 200).send({ data: withPromptTemplateUsage(version), requestId: req.id });
    });
  }
  app.get(item + "/copy", { schema: { params, querystring: templateCopyQuerySchema } }, async (req, reply) => {
    const template = await repo!.getPublishedVersion(req.params.versionId, req.query.stage);
    if (!template) return sendResource(reply, fail("PROMPT_TEMPLATE_NOT_FOUND", 404));
    const { templateId, templateVersionId, versionNo, code, name, kind, stage, executionTarget,
      inputSchema, applicability, body, userPromptTemplate } = template;
    return { data: withPromptTemplateUsage({ templateId, templateVersionId, versionNo, code, name, kind,
      stage, executionTarget, inputSchema, applicability, body, userPromptTemplate }), requestId: req.id };
  });
  app.post("/api/rag/chunks/search", { schema: { body: ragSearchSchema } }, async (req, reply) => {
    if (!ragClient) return sendResource(reply, fail("RAG_NOT_CONFIGURED", 503));
    const { query } = req.body;
    const observation = startTool("rag.query", { query }, { query_length: query.length });
    try {
      const result = await ragClient.search(query);
      finishObservation(observation, { result_count: Array.isArray(result) ? result.length : undefined });
      return { data: result, requestId: req.id };
    } catch (error) {
      failObservation(observation, error);
      throw error;
    }
  });
};
