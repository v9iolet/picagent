import { VIRAL_CREATOR_ATTRIBUTES, VIRAL_MARKETS } from "@picagent/shared/viral-video";
import type { CreatorForm, CreatorMarket } from "@picagent/shared/viral-video-creators";
import { resolveImageSize } from "@picagent/shared/model-settings";
import { asRecord, ok } from "@picagent/core/api-response";
import { fail } from "@picagent/core/api-errors";
import type { FastifyInstance } from "fastify";
import { input, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import { isUuid } from "@picagent/core/http/validators";
import { VIRAL_ORIGINAL_MAX_BYTES, VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES } from "../request-body-limit.js";
import type { StudioServices } from "@picagent/core/services/studio-services";
import { isRegularUser, requireAdminActor, requireAuthenticatedActor } from "@picagent/core/auth/request-actor";
import { creatorView, readBuiltinPortrait, savePortrait } from "@picagent/core/viral-video/creator-images";
import { renderViralPrompt } from "@picagent/core/viral-video/scripting";

const base = "/api/viral-video/creators";
const invalid = () => fail("INVALID_CREATOR_INPUT", 400, "请检查达人信息及市场选项");
const missing = () => fail("CREATOR_NOT_FOUND", 404, "达人不存在或已删除");
const isMarket = (value: unknown): value is CreatorMarket => typeof value === "string" && Object.hasOwn(VIRAL_MARKETS, value);
function shortText(value: unknown, max: number): value is string {
  return typeof value === "string" && !!value.trim() && [...value].length <= max;
}

function parseForm(body: Record<string, unknown>): CreatorForm | null {
  const fields: Record<string, string> = {};
  for (const [key, choices] of Object.entries(VIRAL_CREATOR_ATTRIBUTES)) {
    const value = body[key];
    if (typeof value !== "string" || !Object.hasOwn(choices, value)) return null;
    fields[key] = value;
  }
  if (body.market !== undefined) {
    if (!isMarket(body.market)) return null;
    fields.market = body.market;
  }
  if (body.appearanceDetail !== undefined) {
    if (typeof body.appearanceDetail !== "string" || [...body.appearanceDetail].length > 300) return null;
    fields.appearanceDetail = body.appearanceDetail;
  }
  return fields as CreatorForm;
}

async function generate(services: StudioServices, form: CreatorForm) {
  const vision = await services.resolveVision();
  if (!vision) return fail("VISION_MODEL_NOT_CONFIGURED", 503, "请先配置默认文本模型");
  const { provider, model, imageOptions } = await services.resolveImage();
  if (!provider) return fail("IMAGE_MODEL_NOT_CONFIGURED", 503, "请先配置默认生图模型");
  const ratio = imageOptions.aspectRatios.includes("3:4") ? "3:4" : "1:1";
  if (!imageOptions.sizes.includes("1K") || !imageOptions.aspectRatios.includes(ratio)) {
    return fail("IMAGE_SIZE_UNSUPPORTED", 422, "默认生图模型需要支持 1K 的 3:4 或 1:1 比例");
  }
  const prompts = services.deps.promptRepository;
  const stage = "viral_video_creator_prompt";
  const published = (await prompts?.listPublished(stage))?.find(t => t.code === "viral-video.creator-prompt");
  const template = published && await prompts!.getPublishedVersion(published.templateVersionId, stage);
  if (!template) return fail("PROMPT_TEMPLATE_NOT_FOUND", 404);
  const fields = { appearanceDetail: "", market: "", ...form };
  try {
    const output = await vision.generatePlan({
      templateVersionId: template.templateVersionId, templateBody: renderViralPrompt(template.body, fields),
      userPrompt: renderViralPrompt(template.userPromptTemplate, fields), flow: "viral-video-creator",
      chunks: [], inputImageIds: [], baseVersionIds: [], dynamicInput: {}, humanInput: {},
    });
    const result = asRecord(typeof output === "string" ? JSON.parse(output) : output);
    if (Object.keys(result).length !== 2 || typeof result.prompt !== "string" || !result.prompt.trim() ||
        typeof result.summary !== "string" || !result.summary.trim()) throw new Error("Invalid creator prompt");
    const image = await provider.edit({
      endpoint: "/v1/images/generations", flow: "viral-video-creator", model, prompt: result.prompt,
      image: Buffer.alloc(0), imageFilename: "", imageMimeType: "", n: 1, responseFormat: "b64_json",
      aspectRatio: ratio, size: resolveImageSize("1K", ratio, imageOptions.sizeMode), quality: imageOptions.quality ?? "high",
    });
    return savePortrait(services, image.bytes, { sourceKind: "ai_generated", name: [...result.summary.trim()].slice(0, 40).join(""),
      profileSummary: [...result.summary.trim()].slice(0, 300).join(""), formSnapshot: form, regionKeys: form.market ? [form.market] : [] });
  } catch (error) {
    if (error instanceof Error && error.message === "IMAGE_TOO_MANY_PENDING_TASKS") return fail(error.message, 429);
    return fail("CREATOR_GENERATION_FAILED", 502, "生成达人失败，请检查模型响应后重试");
  }
}

export function registerCreatorRoutes(app: FastifyInstance, services: StudioServices) {
  const repo = services.viralVideoRepository;
  app.get(base, { attachValidation: true, schema: { querystring: schemas.creatorQuerySchema } }, respond(async ({ query, request }) => {
    if (request.validationError) return invalid();
    const scope = query.get("scope") ?? "system";
    const market = query.get("market") || null;
    const rawLimit = query.get("limit") ?? "24";
    const limit = Number(rawLimit);
    if ((scope !== "mine" && scope !== "system") || (market !== null && !isMarket(market)) ||
        !/^\d+$/.test(rawLimit) || limit < 1 || limit > 50) return invalid();
    const cursor = query.get("cursor");
    let afterId: string | null = null;
    let afterTime: string | null = null;
    if (cursor !== null) {
      const parts = cursor.split("~");
      afterId = parts.pop()!;
      if (!isUuid(afterId) || afterId !== afterId.toLowerCase() || parts.length !== Number(scope === "mine")) return invalid();
      if (scope === "mine") {
        afterTime = parts[0];
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(?:\d{3})?Z$/.test(afterTime) ||
            !Number.isFinite(Date.parse(afterTime)) || new Date(afterTime).toISOString().slice(0, 23) !== afterTime.slice(0, 23)) return invalid();
      }
    }
    const rows = await repo.listCreators({ scope, market, afterId, afterTime, limit: limit + 1 });
    const items = rows.slice(0, limit).map(creatorView);
    const last = items.at(-1);
    return ok({ items, nextCursor: last && rows.length > limit ? (scope === "mine" ? last.createdAt + "~" : "") + last.id : null });
  }));
  const portrait = respond(async ({ params, pathname }) => {
    const record = isUuid(params.creatorId) ? await repo.getCreator(params.creatorId.toLowerCase()) : null;
    if (record?.sourceKind !== "system_preset") requireAuthenticatedActor();
    if (!record) return missing();
    if (record.sourceKind === "system_preset" && record.externalImageUrl) {
      const bytes = await readBuiltinPortrait(record.externalImageUrl);
      return bytes ? { ...ok(null), raw: bytes, headers: { "content-type": "image/webp", "cache-control": "private, no-store" } } : missing();
    }
    const key = pathname.endsWith("/thumbnail") ? record.thumbnailObjectKey : record.objectKey;
    if (!key?.startsWith("viral-creators/") || key.split("/").some(segment => segment === ".." || segment === ".")) return missing();
    const object = await services.deps.storage.get(key);
    return object ? { ...ok(null), raw: object.bytes, headers: { "content-type": object.contentType, "cache-control": "private, no-store" } } : missing();
  });
  app.get(base + "/:creatorId/thumbnail", portrait);
  app.get(base + "/:creatorId/image", portrait);
  for (const scope of ["upload", "system"]) {
    app.post(base + "/" + scope, { bodyLimit: VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES, ...input(scope === "system" ? schemas.systemCreatorSchema : schemas.creatorUploadSchema, { bytesBase64: "INVALID_CREATOR_IMAGE", _: "INVALID_CREATOR_INPUT" }) }, respond(async ({ body: payload }) => {
      const body = asRecord(payload);
      const system = scope === "system";
      const name = system ? body.name : body.name ?? "上传达人";
      if (!shortText(name, 40)) return invalid();
      const regionKeys = system ? body.regionKeys : [];
      const profileSummary = system ? body.profileSummary : "本地上传的人物参考图";
      if (!Array.isArray(regionKeys) || (system && !regionKeys.length) || !regionKeys.every(isMarket) || !shortText(profileSummary, 300)) return invalid();
      const encoded = body.bytesBase64;
      if (typeof encoded !== "string" || !encoded.length || encoded.length > 4 * Math.ceil(VIRAL_ORIGINAL_MAX_BYTES / 3) ||
          /[^A-Za-z0-9+/=]/.test(encoded)) return fail("INVALID_CREATOR_IMAGE", 400, "请上传一张有效图片");
      const bytes = Buffer.from(encoded, "base64");
      if (bytes.toString("base64") !== encoded) return fail("INVALID_CREATOR_IMAGE", 400, "图片编码无效");
      return savePortrait(services, bytes, { name: name.trim(), regionKeys: [...new Set(regionKeys)],
        profileSummary: profileSummary.trim(), formSnapshot: null, sourceKind: system ? "system_preset" : "personal_upload" });
    }));
  }
  app.post(base + "/generate", input(schemas.creatorGenerationSchema, "INVALID_CREATOR_INPUT"), respond(async ({ body }) => {
    const form = parseForm(asRecord(body));
    return form ? generate(services, form) : invalid();
  }));
  app.delete(base + "/:creatorId", respond(async ({ params }) => {
    if (!isUuid(params.creatorId)) return missing();
    const id = params.creatorId.toLowerCase();
    if (isRegularUser() && (await repo.getCreator(id))?.sourceKind === "system_preset") requireAdminActor();
    return await repo.deleteCreator(id) ? ok({ deleted: true }) : missing();
  }));
}
