import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import sharp from "sharp";
import { createFastifyApp } from "@picagent/api/app";
import { resolveRequestActor, runWithRequestActor, workspaceOwnerId } from "@picagent/core/auth/request-actor";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { PlanLlmInput } from "@picagent/core/types";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { SUITE_AI_WRITE_IMAGE_BYTES } from "@picagent/shared/creation-schemas";
import { createRoleSessions } from "./role-sessions-fixture.js";

const url = "/api/suites/ai-write";
const file = "prompt/normalized/suite-ai-write.md";
const template = parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file);
const bytes = await sharp({ create: { width: 48, height: 48, channels: 3, background: "white" } }).png().toBuffer();
const base64 = bytes.toString("base64");
const dataUrl = "data:image/png;base64," + base64;

async function fixture(t: TestContext, failure?: string) {
  const { service, reader, admin } = await createRoleSessions();
  const actor = await resolveRequestActor(service, reader);
  const prompts = new MemoryPromptRepository();
  const cards = new MemoryProductCardRepository();
  const storage = new MemoryStorage();
  const repository = new MemorySuiteRepository();
  const calls: PlanLlmInput[] = [];
  await prompts.importRecords([template]);
  await prompts.publishVersion(template.templateVersionId);
  const app = createFastifyApp({
    repository, storage, promptRepository: prompts, productCardRepository: cards, authService: service,
    llmClient: {
      provider: "fake", model: "offline", isFake: true,
      async generatePlan(input) {
        assert.equal(workspaceOwnerId(), actor.kind === "user" && actor.userId);
        calls.push(input);
        if (failure) throw new Error(failure);
        return { productName: "Maxx 折叠杯", sellingPoints: ["便携", "参数【待补充】"], visibleParameters: ["XX ml"],
          targetAudience: "", desiredScenes: ["露营", "图".repeat(650)] };
      },
    },
  });
  t.after(async () => { await app.close(); await app.dispose(); });
  const { suiteId, inputImageIds, productCardId } = await runWithRequestActor(actor, async () => {
    const { id: suiteId } = await repository.createSuite("商品");
    const id = randomUUID();
    const originalObjectKey = `suites/${suiteId}/inputs/${id}/original`;
    await repository.createInputImage({
      id, suiteId, ordinal: 1, originalObjectKey, thumbnailObjectKey: "thumb", sha256: "a".repeat(64),
      width: 48, height: 48, mimeType: "image/png", originalFilename: "cup.png", currentBaseVersionId: null, createdAt: new Date().toISOString(),
    });
    await storage.put({ key: originalObjectKey, bytes, contentType: "image/png" });
    const card = await cards.create({
      id: randomUUID(), fields: { ...emptyProductCardFields(), name: "露营杯", specifications: "带杯盖" },
      status: "published", sourceSessionId: null, revision: 1, images: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    return { suiteId, inputImageIds: [id], productCardId: card.id };
  });
  const post = (payload: object, headers: Record<string, string> = reader) => app.inject({ method: "POST", url, headers, payload });
  return { app, post, admin, calls, suiteId, inputImageIds, productCardId };
}

test("套图帮写注册 OpenAPI 3.1，访客 401，管理员也不能读取其他工作区的原图和商品卡", async t => {
  const { app, admin, post, calls, suiteId, inputImageIds, productCardId } = await fixture(t);
  const spec = (await app.inject({ url: "/api/openapi.json", headers: admin })).json();
  assert.match(spec.openapi, /^3\.1\./);
  assert.ok(spec.paths[url].post.requestBody.content["application/json"].schema.properties.images);
  assert.equal((await post({ images: [dataUrl] }, {})).statusCode, 401);
  assert.equal((await post({ suiteId, inputImageIds }, admin)).statusCode, 404);
  const clone = await app.inject({ method: "POST", url: "/api/suites", headers: admin,
    payload: { name: "补图", cloneFrom: { suiteId, imageIds: inputImageIds } } });
  assert.equal(clone.statusCode, 404);
  assert.equal((await post({ suiteId, images: [dataUrl] }, admin)).statusCode, 404);
  assert.equal((await post({ productCardId, images: [dataUrl] }, admin)).statusCode, 404);
  assert.equal((await post({ suiteId, inputImageIds: [randomUUID()] })).statusCode, 404);
  assert.equal(calls.length, 0);
});

test("本地直传和已建批次按选择顺序帮写，消费已发布模板、商品卡与语言，过滤占位并限制 600 字", async t => {
  const { post, calls, suiteId, inputImageIds, productCardId } = await fixture(t);
  for (const source of [{ images: [base64, { dataUrl }] }, { suiteId, inputImageIds }, { suiteId, inputImageIds, images: [dataUrl] }]) {
    const res = await post({ ...source, productCardId, platform: "taobao", outputLanguage: "中文", draftText: "手持展示" });
    assert.equal(res.statusCode, 200, res.body);
    const { suggestion } = res.json().data;
    assert.equal([...suggestion].length, 600);
    assert.match(suggestion, /^Maxx 折叠杯\n便携\n露营/);
    assert.doesNotMatch(suggestion, /待补|XX/);
    const call = calls.at(-1)!;
    assert.equal(call.templateVersionId, template.templateVersionId);
    assert.equal(call.flow, "suite-ai-write");
    for (const text of ["带杯盖", "中文", "taobao", "手持展示"]) assert.ok(call.userPrompt?.includes(text));
    assert.equal(call.visionImages?.length, (source.images?.length ?? 0) + (source.inputImageIds?.length ?? 0));
    if (source.suiteId) assert.deepEqual(call.visionImages?.[0].bytes, bytes);
    if (source.images) assert.equal(call.visionImages?.at(-1)?.mimeType, "image/jpeg");
  }
  assert.equal((await post({ images: Array(6).fill(dataUrl) })).statusCode, 200);
});

test("套图帮写直传透明 PNG 时用白色填充透明区域", async t => {
  const { post, calls } = await fixture(t);
  const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: "transparent" } }).png().toBuffer();
  assert.equal((await post({ images: [png.toString("base64")] })).statusCode, 200);
  const pixels = await sharp(calls[0].visionImages![0].bytes).raw().toBuffer();
  assert.ok(pixels.every(channel => channel >= 250));
});

test("套图帮写区分视觉模型超时与普通提取失败", async t => {
  for (const failure of ["LLM_TIMEOUT", "INVALID_OUTPUT"]) {
    const { post } = await fixture(t, failure);
    const res = await post({ images: [dataUrl] });
    const timeout = failure === "LLM_TIMEOUT";
    assert.equal(res.statusCode, timeout ? 504 : 502);
    assert.equal(res.json().error.code, timeout ? "LLM_TIMEOUT" : "SUITE_AI_WRITE_FAILED");
    assert.match(res.json().error.message, timeout ? /超时/ : /清晰原图/);
  }
});

test("套图帮写拒绝空图、重复 ID、数量超限、格式伪造和超大图片", async t => {
  const { post, calls, suiteId, inputImageIds } = await fixture(t);
  for (const payload of [{}, { inputImageIds }, { suiteId, inputImageIds: [...inputImageIds, ...inputImageIds] },
    { suiteId, inputImageIds, images: Array(6).fill(dataUrl) }, { images: Array(7).fill(dataUrl) },
    { images: [dataUrl.replace("png", "jpeg")] }, { images: ["abc"] }, { images: [] },
    { images: [Buffer.alloc(SUITE_AI_WRITE_IMAGE_BYTES + 1).toString("base64")] }]) {
    assert.equal((await post(payload)).statusCode, 400);
  }
  assert.equal(calls.length, 0);
});
