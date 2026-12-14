import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { asRecord, dataOf, type AppResponse } from "@picagent/core/api-response";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { resolveRequestBodyLimit } from "@picagent/api/request-body-limit";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { AiWriteLlmInput } from "@picagent/core/types";
import { emptyProductCardFields } from "@picagent/shared/product-card";

const path = "/api/viral-video/ai-write";
const file = "prompt/normalized/viral-video-ai-write.md";
const template = parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file);
const png = await sharp({ create: { width: 640, height: 320, channels: 3, background: "red" } }).png().toBuffer();
const dataUrl = "data:image/png;base64," + png.toString("base64");

async function fixture(visionConfigured = true) {
  const cards = new MemoryProductCardRepository();
  const card = await cards.create({
    id: randomUUID(), fields: { ...emptyProductCardFields(), name: "折叠杯", specifications: "带杯盖" },
    status: "published", sourceSessionId: null, revision: 1, images: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  const prompts = new MemoryPromptRepository();
  await prompts.importRecords([template]);
  await prompts.publishVersion(template.templateVersionId);
  const calls: AiWriteLlmInput[] = [];
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const app = createSuiteStudioApp({
    repository, storage, productCardRepository: cards, promptRepository: prompts,
    llmClient: visionConfigured ? {
      isFake: true, provider: "stub", model: "offline",
      async generatePlan() { throw new Error("unexpected plan call"); },
      async generateViralAiWrite(input) {
        calls.push(input);
        return "用近景展示杯盖闭合。\n【待补充：功效】\n" + "😀".repeat(1000);
      },
    } : undefined,
  });
  const post = (body: Record<string, unknown>) => app.request("POST", path, { body });
  return { post, app, repository, storage, cards, card, prompts, calls };
}

function expectError(res: AppResponse, status: number, code: string) {
  assert.equal(res.status, status);
  assert.ok("error" in res.body);
  assert.equal(res.body.error.code, code);
}

test("帮写门禁校验商品卡、原图数量和格式", async () => {
  const f = await fixture();
  for (const productCardId of [undefined, null, "bad", randomUUID()]) {
    expectError(await f.post({ productCardId, images: [dataUrl] }), 400, "VIRAL_PRODUCT_CARD_REQUIRED");
  }
  for (const images of [undefined, [], Array(6).fill(dataUrl), ["unusable"], ["data:image/jpeg;base64," + png.toString("base64")]]) {
    expectError(await f.post({ productCardId: f.card.id, images }), 400, "VIRAL_IMAGES_REQUIRED");
  }
  expectError(await f.post({ productCardId: f.card.id, suiteId: randomUUID(), inputImageIds: [randomUUID()] }), 400, "VIRAL_IMAGES_REQUIRED");
  await f.cards.setStatus(f.card.id, "archived", new Date().toISOString());
  expectError(await f.post({ productCardId: f.card.id, images: [dataUrl] }), 400, "VIRAL_PRODUCT_CARD_REQUIRED");
  assert.equal(f.calls.length, 0);
});

test("使用本批缩略图、商品事实与已发布模板，返回建议和版本快照", async () => {
  const f = await fixture();
  const draft = await f.prompts.copyVersion(template.templateVersionId);
  assert.ok(draft);
  await f.prompts.publishVersion(draft.templateVersionId);
  const response = await f.post({
    productCardId: f.card.id, images: [dataUrl, { base64: png.toString("base64") }],
    draftText: "拍盖子", market: "china", language: "pure_music", platformRatio: "douyin-9:16",
  });
  assert.equal(response.status, 200);
  const data = asRecord(dataOf(response));
  assert.equal(data.truncated, true);
  assert.ok(typeof data.suggestion === "string");
  assert.equal([...data.suggestion].length, 1000);
  assert.match(data.suggestion, /杯盖闭合/);
  assert.doesNotMatch(data.suggestion, /【待补充/);
  assert.deepEqual(data.templateSnapshot, { code: template.code, templateVersionId: draft.templateVersionId, versionNo: 2, sourceSha256: draft.sourceSha256 });
  const [call] = f.calls;
  for (const value of ["折叠杯", "带杯盖", "拍盖子", "china", "pure_music", "douyin-9:16"]) assert.ok(call.userPrompt.includes(value));
  assert.equal(call.visionImages.length, 2);
  const thumbnail = await sharp(call.visionImages[0].bytes).metadata();
  assert.equal(thumbnail.format, "jpeg");
  assert.ok(thumbnail.width < 640);
  assert.ok(resolveRequestBodyLimit("POST", path) > 5 * Math.ceil(20 * 1024 * 1024 / 3) * 4);
});

test("按用户选择顺序读取已上传原图，未配置视觉模型返回 503", async () => {
  const f = await fixture();
  const suite = await f.repository.createSuite("原图");
  const inputImageIds = [];
  for (const color of ["green", "blue"]) {
    const bytes = await sharp({ create: { width: 300, height: 300, channels: 3, background: color } }).png().toBuffer();
    const res = await f.app.upload(suite.id, { bytes, filename: color + ".png", mimeType: "image/png" });
    assert.equal(res.status, 201);
    inputImageIds.push(asRecord(dataOf(res)).id);
  }
  inputImageIds.reverse();
  const response = await f.post({ productCardId: f.card.id, suiteId: suite.id, inputImageIds });
  assert.equal(response.status, 200);
  assert.deepEqual(f.calls[0].visionImages.map(image => image.id), inputImageIds);
  const absent = await fixture(false);
  expectError(await absent.post({ productCardId: absent.card.id, images: [dataUrl] }), 503, "VISION_MODEL_NOT_CONFIGURED");
});

test("内联原图兼容空引用和大小写 MIME，剥离草稿占位符并保留有效文字", async () => {
  const f = await fixture();
  const result = await f.post({
    productCardId: f.card.id, inputImageIds: null, images: [{ mimeType: "IMAGE/PNG", dataUrl }],
    draftText: "【待补充：容量】拍杯盖\n【待补充：场地\n保留手部特写",
  });
  assert.equal(result.status, 200);
  assert.doesNotMatch(f.calls[0].userPrompt, /待补充|容量|场地/);
  assert.match(f.calls[0].userPrompt, /拍杯盖/);
  assert.match(f.calls[0].userPrompt, /保留手部特写/);
});

test("帮写按 Unicode 字符校验草稿长度，拒绝类型错误和无效选项", async () => {
  const f = await fixture();
  const body = { productCardId: f.card.id, images: [dataUrl] };
  for (const draftText of ["😀".repeat(1001), {}, "【待补充" + "字".repeat(1000) + "】"]) {
    expectError(await f.post({ ...body, draftText }), 400, "VIRAL_INVALID_DRAFT_TEXT");
  }
  for (const options of [{ market: "__proto__" }, { market: "elsewhere" }, { language: 10 }, { platformRatio: "16:9" }]) {
    expectError(await f.post({ ...body, ...options }), 400, "VIRAL_INVALID_OPTION");
  }
  assert.equal(f.calls.length, 0);
  assert.equal((await f.post({ ...body, draftText: "😀".repeat(1000) })).status, 200);
});

test("存储故障返回 503，已删除批次中的原图不可再次使用", async t => {
  const f = await fixture();
  const suite = await f.repository.createSuite("测试原图");
  const image = await f.app.upload(suite.id, { bytes: png, filename: "cup.png", mimeType: "image/png" });
  assert.equal(image.status, 201);
  const body = { suiteId: suite.id, productCardId: f.card.id, inputImageIds: [asRecord(dataOf(image)).id] };
  const read = t.mock.method(f.storage, "get", async () => { throw new Error("unavailable"); });
  expectError(await f.post(body), 503, "VIRAL_IMAGE_STORAGE_UNAVAILABLE");
  await f.repository.deleteSuite(suite.id);
  expectError(await f.post(body), 400, "VIRAL_IMAGES_REQUIRED");
  assert.equal(read.mock.callCount(), 1);
  assert.equal(f.calls.length, 0);
});
