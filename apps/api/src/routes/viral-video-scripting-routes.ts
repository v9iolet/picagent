import { VIRAL_AI_WRITE_BODY_MAX_BYTES } from "../request-body-limit.js";
import { workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { randomUUID } from "node:crypto";
import { formatProductCardFacts } from "@picagent/shared/product-card";
import { VIRAL_MARKETS, VIRAL_LANGUAGES, VIRAL_PLATFORM_RATIOS } from "@picagent/shared/viral-video";
import { fail } from "@picagent/core/api-errors";
import { asRecord, ok, type AppResponse } from "@picagent/core/api-response";
import type { FastifyInstance } from "fastify";
import { input, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import { isUuid } from "@picagent/core/http/validators";
import sharp from "sharp";
import { VIRAL_ORIGINAL_MAX_BYTES } from "../request-body-limit.js";
import { BatchError, resolveVideoReferences } from "@picagent/core/viral-video/batch-input";
import type { StudioServices } from "@picagent/core/services/studio-services";
import type { PlanVisionImage } from "@picagent/core/types";
import { renderViralPrompt } from "@picagent/core/viral-video/scripting";

async function inlineThumbnail(value: unknown): Promise<PlanVisionImage | null> {
  const entry = asRecord(value);
  const raw = typeof value === "string" ? value : entry.dataUrl ?? entry.bytesBase64 ?? entry.base64;
  if (typeof raw !== "string" || raw.length > 4 * Math.ceil(VIRAL_ORIGINAL_MAX_BYTES / 3) + 64) return null;
  const prefix = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(raw);
  const encoded = raw.slice(prefix?.[0].length ?? 0);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > VIRAL_ORIGINAL_MAX_BYTES) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: 40_000_000 });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format) || (metadata.pages ?? 1) > 1) return null;
    const mime = "image/" + metadata.format;
    if ((entry.mimeType != null && (typeof entry.mimeType !== "string" || entry.mimeType.toLowerCase() !== mime)) || (prefix && prefix[1].toLowerCase() !== mime)) return null;
    const thumbnail = await image.rotate().resize({ width: 420, height: 280, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 }).toBuffer();
    return { id: randomUUID(), sourceKind: "original", sourceVersionId: null, mimeType: "image/jpeg", bytes: thumbnail };
  } catch { return null; }
}

async function readImages(body: Record<string, unknown>, services: StudioServices): Promise<PlanVisionImage[] | AppResponse | null> {
  const entries = body.inputImageIds ?? body.images;
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 5) return null;
  if (body.inputImageIds == null) {
    const images: PlanVisionImage[] = [];
    for (const entry of entries) {
      const image = await inlineThumbnail(entry);
      if (!image) return null;
      images.push(image);
    }
    return images;
  }
  if (!isUuid(body.suiteId) || !entries.every(isUuid) || new Set(entries).size !== entries.length) return null;
  if (!await services.deps.repository.getSuite(body.suiteId)) return workspaceOwnerId() ? fail("INVALID_SUITE_ID", 404) : null;
  const [uploads, batchImages] = await Promise.all([
    services.deps.repository.getInputImages(body.suiteId), services.viralVideoRepository.listProductImages(body.suiteId),
  ]);
  const byId = new Map([...uploads, ...batchImages].map(image => [image.id, image.thumbnailObjectKey]));
  const result: PlanVisionImage[] = [];
  for (const id of entries) {
    const key = byId.get(id);
    if (!key) return workspaceOwnerId() ? fail("INVALID_INPUT_IMAGE", 404) : null;
    let object;
    try {
      object = await services.deps.storage.get(key);
    } catch {
      return fail("VIRAL_IMAGE_STORAGE_UNAVAILABLE", 503, "暂时无法读取原图，请稍后重试");
    }
    if (!object) return null;
    result.push({ id, mimeType: object.contentType, bytes: object.bytes, sourceKind: "original", sourceVersionId: null });
  }
  return result;
}

function stripPlaceholders(text: string) {
  return text.replace(/【待补充[^】\n]*(?:】|$)/gmu, "").trim();
}

export function registerViralVideoScriptingRoutes(app: FastifyInstance, services: StudioServices) {
  app.post("/api/viral-video/ai-write", { bodyLimit: VIRAL_AI_WRITE_BODY_MAX_BYTES, ...input(schemas.videoAiWriteSchema, { draftText: "VIRAL_INVALID_DRAFT_TEXT", images: "VIRAL_IMAGES_REQUIRED", _: "VIRAL_INVALID_OPTION" }) }, respond(async ({ body: payload }) => {
    const body = asRecord(payload);
    let card;
    try {
      ({ card } = await resolveVideoReferences(services, body));
    } catch (error) {
      if (!(error instanceof BatchError)) throw error;
      return error.code === "PRODUCT_CARD_NOT_AVAILABLE" && error.status === 400
        ? fail("VIRAL_PRODUCT_CARD_REQUIRED", 400, "请选择已发布的商品信息卡") : fail(error.code, error.status, error.message);
    }
    if (!card.snapshot) return fail("VIRAL_PRODUCT_CARD_REQUIRED", 400, "请选择已发布的商品信息卡");
    const draft = body.draftText ?? "";
    if (typeof draft !== "string" || draft.length > 2000 || Array.from(draft).length > 1000) {
      return fail("VIRAL_INVALID_DRAFT_TEXT", 400, "草稿须为 1000 字以内的文本");
    }
    const fields: Record<string, string> = { draftText: stripPlaceholders(draft), productCardFacts: formatProductCardFacts(card.snapshot) };
    for (const [key, allowed] of Object.entries({ market: VIRAL_MARKETS, language: VIRAL_LANGUAGES, platformRatio: VIRAL_PLATFORM_RATIOS })) {
      const value = body[key];
      if (value != null && (typeof value !== "string" || !Object.hasOwn(allowed, value))) {
        return fail("VIRAL_INVALID_OPTION", 400, `无效的 ${key} 选项`);
      }
      fields[key] = value ?? "";
    }
    const images = await readImages(body, services);
    if (!images) return fail("VIRAL_IMAGES_REQUIRED", 400, "请提供 1–5 张有效商品原图");
    if (!Array.isArray(images)) return images;
    const vision = await services.resolveVision();
    if (!vision?.generateViralAiWrite) return fail("VISION_MODEL_NOT_CONFIGURED", 503, "请先配置默认文本模型");
    const prompts = services.deps.promptRepository;
    if (!prompts) return fail("PROMPT_REPOSITORY_NOT_CONFIGURED", 503);
    const stage = "viral_video_ai_write";
    const published = (await prompts.listPublished(stage)).find(item => item.code === "viral-video.ai-write");
    const template = published && await prompts.getPublishedVersion(published.templateVersionId, stage);
    if (!template) return fail("PROMPT_TEMPLATE_NOT_FOUND", 404);
    const failed = () => fail("VIRAL_AI_WRITE_FAILED", 502, "文本模型未能生成有效的卖点建议");
    try {
      const output = await vision.generateViralAiWrite({
        templateVersionId: template.templateVersionId, templateBody: renderViralPrompt(template.body, fields),
        userPrompt: renderViralPrompt(template.userPromptTemplate, fields), visionImages: images,
      });
      if (typeof output !== "string") return failed();
      const text = stripPlaceholders(output);
      if (!text) return failed();
      const characters = Array.from(text);
      return ok({
        suggestion: characters.slice(0, 1000).join(""), truncated: characters.length > 1000,
        templateSnapshot: { code: template.code, templateVersionId: template.templateVersionId, versionNo: template.versionNo, sourceSha256: template.sourceSha256 },
      });
    } catch { return failed(); }
  }));
}
