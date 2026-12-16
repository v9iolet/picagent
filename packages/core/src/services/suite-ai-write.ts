import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { SUITE_AI_WRITE_IMAGE_BYTES, type SuiteAiWriteInput } from "@picagent/shared/creation-schemas";
import { formatProductCardFacts } from "@picagent/shared/product-card";
import { fail } from "../api-errors.js";
import { asRecord, ok } from "../api-response.js";
import { isUuid } from "../http/validators.js";
import { resolvePublishedProductCardSnapshot } from "../product-cards-api.js";
import type { PlanVisionImage } from "../types.js";
import type { StudioServices } from "./studio-services.js";

async function inlineImage(entry: unknown): Promise<PlanVisionImage | null> {
  const fields = asRecord(entry);
  const value = typeof entry === "string" ? entry : fields.dataUrl ?? fields.base64 ?? fields.bytesBase64;
  if (typeof value !== "string" || value.length > 4 * Math.ceil(SUITE_AI_WRITE_IMAGE_BYTES / 3) + 64) return null;
  const prefix = /^data:(image\/(?:jpeg|png|webp));base64,/i.exec(value);
  const encoded = value.slice(prefix?.[0].length ?? 0);
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) return null;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > SUITE_AI_WRITE_IMAGE_BYTES) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: 40_000_000 });
    const { format, pages } = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(format) || (pages ?? 1) > 1) return null;
    const type = "image/" + format;
    if ((prefix && prefix[1].toLowerCase() !== type) || (fields.mimeType && fields.mimeType !== type)) return null;
    const resized = await image.rotate().resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg().toBuffer();
    return { id: randomUUID(), sourceKind: "original", sourceVersionId: null, mimeType: "image/jpeg", bytes: resized };
  } catch { return null; }
}

function suggestionFrom(output: unknown) {
  const result = asRecord(typeof output === "string" ? JSON.parse(output) : output);
  const lines = [result.productName, ...[result.sellingPoints, result.visibleParameters, result.targetAudience, result.desiredScenes].flat()];
  const clean = lines.flatMap(item => typeof item === "string" ? item.split(/\r?\n/).map(line => line.trim()) : [])
    .filter(line => line && !/待补|待填|待确认|暂无|未知|占位|\b(?:TBD|TBC|N\/A|unknown)\b|(?<![a-z])xx+(?![a-z])|[?？]{2,}|\{.+?\}/iu.test(line));
  return Array.from([...new Set(clean)].join("\n")).slice(0, 600).join("");
}

export async function suiteAiWrite(
  { deps, resolveVision, productCardRepository }: Pick<StudioServices, "deps" | "resolveVision" | "productCardRepository">,
  body: SuiteAiWriteInput,
) {
  const { suiteId, inputImageIds = [], images = [] } = body;
  const invalid = () => fail("INVALID_INPUT_IMAGE", 400, "请提供 1–6 张有效原图，直传图片每张不超过 2 MiB。");
  const visionImages: PlanVisionImage[] = [];
  if (suiteId !== undefined) {
    if (!isUuid(suiteId) || !await deps.repository.getSuite(suiteId)) return fail("INVALID_SUITE_ID", 404);
    if (!inputImageIds.length || inputImageIds.length + images.length > 6 || new Set(inputImageIds).size !== inputImageIds.length) return invalid();
    const originals = await deps.repository.getInputImages(suiteId);
    for (const id of inputImageIds) {
      const original = originals.find(image => image.id === id);
      if (!original) return fail("INVALID_INPUT_IMAGE", 404);
      const file = await deps.storage.get(original.originalObjectKey.replace(/\/original$/, "/generation-input.jpg"))
        ?? await deps.storage.get(original.originalObjectKey);
      if (!file) return fail("PLAN_INPUT_IMAGE_NOT_FOUND", 409);
      visionImages.push({ id, sourceKind: "original", sourceVersionId: null, bytes: file.bytes, mimeType: file.contentType });
    }
  } else if (inputImageIds.length) return invalid();
  if (!visionImages.length && !images.length) return invalid();
  for (const entry of images) {
    const image = await inlineImage(entry);
    if (!image) return invalid();
    visionImages.push(image);
  }
  const card = await resolvePublishedProductCardSnapshot(body.productCardId, productCardRepository);
  if (!card.ok) return card.response;
  const vision = await resolveVision();
  if (!vision) return fail("VISION_MODEL_NOT_CONFIGURED", 503, "请先配置默认文本模型");
  const prompts = deps.promptRepository;
  const active = (await prompts?.listPublished("suite_ai_write"))?.find(item => item.code === "suite.ai-write");
  const template = active && await prompts?.getPublishedVersion(active.templateVersionId, "suite_ai_write");
  if (!template) return fail("PROMPT_TEMPLATE_NOT_FOUND", 404);
  const ids = visionImages.map(image => image.id);
  const fields: Record<string, string> = {
    inputImageIds: JSON.stringify(ids), productCardFacts: card.snapshot ? formatProductCardFacts(card.snapshot) : "",
    platform: body.platform ?? "", language: body.outputLanguage ?? body.language ?? "中文", draftText: body.draftText ?? "",
  };
  const render = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => fields[key] ?? "");
  const failed = () => fail("SUITE_AI_WRITE_FAILED", 502, "未能从图片中提取有效卖点，请换一张清晰原图重试。");
  try {
    const output = await vision.generatePlan({
      flow: "suite-ai-write", templateVersionId: template.templateVersionId, templateBody: render(template.body),
      userPrompt: render(template.userPromptTemplate ?? ""), inputImageIds: ids, visionImages,
      dynamicInput: fields, humanInput: {}, baseVersionIds: [], chunks: [],
    });
    const suggestion = suggestionFrom(output);
    return suggestion ? ok({ suggestion }) : failed();
  } catch (error) {
    if (error instanceof Error && error.message === "LLM_TIMEOUT") {
      return fail("LLM_TIMEOUT", 504, "AI 帮写超时，请稍后重试。");
    }
    return failed();
  }
}
