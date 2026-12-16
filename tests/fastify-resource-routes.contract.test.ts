import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import test, { type TestContext } from "node:test";
import sharp from "sharp";
import { createFastifyApp } from "@picagent/api/app";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { ModelSettings, MemoryModelSettingsRepository } from "@picagent/core/model-settings";
import { PRODUCT_ONBOARDING_SCHEMA_VERSION } from "@picagent/core/product-onboarding/index";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { createModelChannelNetwork } from "@picagent/core/providers/model-channel-network";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { emptyProductCardFields, validateProductCardFields } from "@picagent/shared/product-card";
import { createRoleSessions } from "./role-sessions-fixture.js";

const cards = "/api/product-cards";
const sessions = "/api/product-onboarding/sessions";
const templates = "/api/prompt-templates";
const settings = "/api/model-settings";
const library = "/api/library/resources";
const facts = {
  ...emptyProductCardFields(), name: "水杯", sellingPoints: ["便携"], specifications: "500 ml",
  materialsCraft: "玻璃", audienceScenarios: "办公", packageContents: "杯子 ×1",
};

function host(t: TestContext, deps: Partial<StudioDependencies> = {}) {
  const app = createFastifyApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), ...deps });
  t.after(async () => { await app.close(); await app.dispose(); });
  return app;
}

function error(response: { statusCode: number; json(): any }, status: number, code: string) {
  const body = response.json();
  assert.equal(response.statusCode, status, JSON.stringify(body));
  assert.ok(body.requestId);
  assert.equal(body.error.code, code);
  assert.match(body.error.message, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(JSON.stringify(body), /Invalid input|expected |ZodError|stack/);
  return body.error;
}

test("六组资源接口以原生路径、参数和请求体出现在 OpenAPI，平台规则允许访客读取", async t => {
  const { service, admin } = await createRoleSessions();
  const app = host(t, { authService: service });
  assert.equal((await app.inject("/api/platforms")).statusCode, 200);
  error(await app.inject(cards), 401, "UNAUTHORIZED");
  const { paths } = (await app.inject({ url: "/api/openapi.json", headers: admin })).json();
  for (const [path, methods] of [
    [cards, "get post"], [cards + "/{id}", "get patch delete"], [cards + "/{id}/archive", "post"],
    [cards + "/{id}/restore", "post"], [cards + "/{id}/images/{imageId}/preview/{variant}", "get"],
    [sessions, "get post"], [sessions + "/{id}", "get delete"], [sessions + "/{id}/messages", "post"],
    [sessions + "/{id}/draft", "patch"], [sessions + "/{id}/publish", "post"],
    [sessions + "/{id}/images/{imageId}/preview/{variant}", "get"],
    [settings, "get"], [settings + "/channels", "post"], [settings + "/channels/{channelId}", "put delete"],
    [settings + "/models", "post"], [settings + "/preferences", "patch"],
    [library, "get"], ["/api/library/assets", "get"], [library + "/{resourceId}", "get delete"],
    [library + "/{resourceId}/status", "post"], [library + "/{resourceId}/preview", "get"],
    [library + "/batch-delete", "post"], ["/api/library/reverse-reference-assets", "post"],
    [templates, "get post"], [templates + "/{versionId}", "get patch"], [templates + "/{versionId}/versions", "get"],
    [templates + "/{versionId}/copy", "get post"], [templates + "/{versionId}/publish", "post"],
    [templates + "/{versionId}/retire", "post"], ["/api/rag/chunks/search", "post"], ["/api/platforms", "get"],
  ]) {
    for (const method of methods.split(" ")) assert.ok(paths[path]?.[method], method + " " + path);
  }
  assert.ok(paths[cards].post.requestBody.content["application/json"].schema.properties.sellingPoints);
  assert.ok(paths[library].get.parameters.some((param: { name: string }) => param.name === "resourceType"));
});

test("共享商品规则按 Unicode 字符计数，区分缺失、超长与非文本，错误只含中文提示", async t => {
  const app = host(t);
  const payload = { ...facts, name: "  " + "🌷".repeat(120), sellingPoints: ["  ", " 轻便 "], usageDemoHighlights: null };
  assert.deepEqual(validateProductCardFields(payload), {
    ok: true, value: { ...facts, name: payload.name.trim(), sellingPoints: ["轻便"] },
  });
  const post = (payload: object) => app.inject({ method: "POST", url: cards, payload });
  const missing = error(await post({ ...facts, name: null, sellingPoints: [" "] }), 400, "PRODUCT_CARD_REQUIRED_FIELDS_MISSING");
  assert.deepEqual(missing.missingFields, ["name", "sellingPoints"]);
  assert.deepEqual(missing.details.missingFields, missing.missingFields);
  assert.equal(missing.details.fieldErrors.name, "请填写商品名称");
  const mixed = error(await post({ ...facts, name: " ", sellingPoints: [123], usageDemoHighlights: "长".repeat(1001) }),
    400, "PRODUCT_CARD_VALIDATION_FAILED");
  assert.equal(mixed.details.fieldErrors.sellingPoints, "每条核心卖点必须是文本");
  assert.equal(mixed.details.fieldErrors.usageDemoHighlights, "使用方法 / 动态演示亮点不能超过 1000 字");
  error(await app.inject(cards + "?limit=101"), 400, "INVALID_PAGINATION");
  error(await app.inject(cards + "?status=draft"), 400, "PRODUCT_CARD_INVALID_STATUS");
  error(await app.inject(cards + "?status=published&status=all"), 400, "PRODUCT_CARD_INVALID_STATUS");
  error(await app.inject(sessions + "?status=draft&status=all"), 400, "PRODUCT_ONBOARDING_INVALID_STATUS");
  for (const base of [cards, sessions]) {
    error(await app.inject(base + "/bad/images/bad/preview/other"), 404, "NOT_FOUND");
  }
  error(await app.inject({ method: "POST", url: sessions, payload: {
    txtFiles: [{ filename: "说明.txt", content: "参数\u0000" }],
  } }), 400, "PRODUCT_ONBOARDING_TXT_INVALID_UTF8");
  error(await app.inject({ method: "POST", url: sessions, payload: { message: "字".repeat(10001) } }),
    400, "PRODUCT_ONBOARDING_MESSAGE_TOO_LONG");
});

test("五个供应商图片写接口均使用 100 MiB 限制，超限在字段校验之前返回 413", async t => {
  const app = host(t);
  const limit = 100 * 1024 ** 2;
  const limits: number[] = [];
  app.addHook("onRequest", async req => { limits.push(req.routeOptions.bodyLimit); });
  for (const [method, url] of [
    ["POST", cards], ["PATCH", cards + "/id"], ["POST", sessions],
    ["POST", sessions + "/id/messages"], ["PATCH", sessions + "/id/draft"],
  ] as const) {
    const headers = { "content-type": "application/json", "content-length": String(limit + 1) };
    error(await app.inject({ method, url, headers, payload: "{}" }), 413, "PAYLOAD_TOO_LARGE");
  }
  assert.deepEqual(limits, Array(5).fill(limit));
  // Chunked requests bypass the declared-length check. Reuse one buffer for the entire stream.
  const chunk = Buffer.alloc(1024 ** 2, 32);
  for (const url of [cards, sessions]) {
    const headers = { "transfer-encoding": "chunked", "content-type": "application/json" };
    const payload = Readable.from([...Array(100).fill(chunk), Buffer.from("x")]);
    error(await app.inject({ method: "POST", url, headers, payload }), 413, "PAYLOAD_TOO_LARGE");
  }
});

test("渠道拒绝私网和混合 DNS 应答，密钥与默认模型按工作区隔离", async t => {
  const { service, reader, admin } = await createRoleSessions();
  const network = createModelChannelNetwork({ allowPrivateBaseUrl: false, lookup: async () =>
    [{ address: "1.1.1.1", family: 4 }, { address: "10.0.0.1", family: 4 }] });
  const app = host(t, { authService: service, modelSettings: new ModelSettings(new MemoryModelSettingsRepository(), network) });
  const channel = { name: "测试", apiKey: "private-test-key",
    models: [{ id: "test", capability: "image", protocol: "openai-images" }, { id: "test", capability: "vision", protocol: "openai-chat" }, { id: "test", capability: "video", protocol: "openai-videos" }] };
  const url = settings + "/channels";
  for (const baseUrl of ["http://127.0.0.1", "https://mixed.test"]) {
    const denied = await app.inject({ method: "POST", url, headers: reader, payload: { ...channel, baseUrl } });
    error(denied, 400, "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN");
    assert.equal(denied.headers["cache-control"], "no-store");
  }
  const created = await app.inject({ method: "POST", url, headers: reader, payload: { ...channel, baseUrl: "https://1.1.1.1" } });
  assert.equal(created.statusCode, 201);
  assert.doesNotMatch(created.payload, /private-test-key|"apiKey"/);
  const saved = created.json().data.channels[0];
  assert.equal(saved.hasApiKey, true);
  const ref = { channelId: saved.id, modelId: "test" };
  const prefs = await app.inject({ method: "PATCH", url: settings + "/preferences", headers: reader,
    payload: { image: ref, vision: ref, video: ref } });
  assert.deepEqual(prefs.json().data.preferences.video, ref);
  const other = await app.inject({ url: settings, headers: admin });
  assert.deepEqual(other.json().data, { channels: [], preferences: { image: null, vision: null, video: null } });
  error(await app.inject({ method: "DELETE", url: url + "/" + saved.id, headers: admin }), 404, "MODEL_CHANNEL_NOT_FOUND");
});

test("管理员可新建、复制和发布草稿，普通用户无法通过模板、资产库或 RAG 访问模板", async t => {
  const { service, admin, reader } = await createRoleSessions();
  const app = host(t, { authService: service, promptRepository: new MemoryPromptRepository(), libraryRepository: new MemoryLibraryRepository() });
  for (const url of [templates, "/api/%70rompt-templates", library + "?resourceType=prompt_template",
    library + "/prompt%3Aexample", library + "/prompt-template%3Aexample/preview"]) {
    error(await app.inject({ url, headers: reader }), 403, "FORBIDDEN");
  }
  error(await app.inject({ method: "POST", url: "/api/rag/chunks/search", headers: reader }), 403, "FORBIDDEN");
  error(await app.inject({ method: "POST", url: library + "/batch-delete", headers: reader, payload: { ids: ["prompt:example"] } }),
    403, "FORBIDDEN");
  const payload = {
    code: "example.draft", name: "示例", kind: "planner", stage: "plan", executionTarget: "llm", body: "正文",
  };
  error(await app.inject({ method: "POST", url: templates, headers: admin, payload: { ...payload, stage: "product_onboarding" } }),
    400, "INVALID_PROMPT_TEMPLATE_CONTRACT");
  const draft = await app.inject({ method: "POST", url: templates, headers: admin, payload });
  assert.equal(draft.statusCode, 201);
  const item = templates + "/" + draft.json().data.templateVersionId;
  const headers = { ...admin, "content-type": "application/json" };
  const published = await app.inject({ method: "POST", url: item + "/publish", headers });
  assert.equal(published.json().data.status, "published");
  error(await app.inject({ method: "PATCH", url: item, headers, payload: { body: "编辑" } }), 404, "PROMPT_DRAFT_NOT_FOUND");
  const copy = await app.inject({ method: "POST", url: item + "/copy", headers });
  assert.equal(copy.statusCode, 201);
  assert.equal(copy.json().data.status, "draft");
  const version = templates + "/" + copy.json().data.templateVersionId;
  const edited = await app.inject({ method: "PATCH", url: version, headers, payload: { body: "第二版" } });
  assert.equal(edited.json().data.body, "第二版");
  const retired = await app.inject({ method: "POST", url: item + "/retire", headers });
  assert.equal(retired.json().data.status, "retired");
  error(await app.inject({ method: "PATCH", url: item, headers, payload: { body: "编辑" } }), 404, "PROMPT_DRAFT_NOT_FOUND");
});

test("商品卡和建档会话只允许本人访问，原图与缩略图保留二进制内容及缓存头", async t => {
  const { service, admin, reader } = await createRoleSessions();
  const promptRepository = new MemoryPromptRepository();
  const file = "prompt/normalized/product-onboarding.md";
  const template = parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file);
  await promptRepository.importRecords([template]);
  await promptRepository.publishVersion(template.templateVersionId);
  const app = host(t, { authService: service, promptRepository, llmClient: {
    provider: "fake", model: "fake", isFake: true, async generatePlan() { assert.fail(); },
    async generateProductOnboarding() {
      return { schemaVersion: PRODUCT_ONBOARDING_SCHEMA_VERSION, reply: "已建档", draftCard: facts, missingRequiredFields: [] };
    },
  } });
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "blue" } }).png().toBuffer();
  const supplierImages = [{ filename: "供应商.png", bytesBase64: "data:image/png;base64," + png.toString("base64") }];
  for (const [url, input, code] of [
    [sessions, { message: "新品" }, "PRODUCT_ONBOARDING_SESSION_NOT_FOUND"],
    [cards, facts, "PRODUCT_CARD_NOT_FOUND"],
  ] as const) {
    const created = await app.inject({ method: "POST", url, headers: reader, payload: { ...input, supplierImages } });
    assert.equal(created.statusCode, 201);
    const { id, supplierImages: [image] } = created.json().data;
    error(await app.inject({ url: url + "/" + id, headers: admin }), 404, code);
    const editUrl = url + "/" + id + (url === sessions ? "/draft" : "");
    const malformed = { name: 123 };
    error(await app.inject({ method: "PATCH", url: editUrl, headers: admin, payload: malformed }), 404, code);
    const invalid = error(await app.inject({ method: "PATCH", url: editUrl, headers: reader, payload: malformed }),
      400, "PRODUCT_CARD_VALIDATION_FAILED");
    assert.equal(invalid.details.fieldErrors.name, "商品名称必须是文本");
    if (url === sessions) {
      const patched = await app.inject({ method: "PATCH", url: editUrl, headers: reader, payload: { draftCard: { name: "新水杯" } } });
      assert.deepEqual(patched.json().data.draftCard, { ...facts, name: "新水杯" });
      const published = await app.inject({ method: "POST", url: sessions + "/" + id + "/publish", headers: reader });
      assert.equal(published.json().data.productCard.name, "新水杯");
      error(await app.inject({ method: "PATCH", url: editUrl, headers: reader, payload: malformed }),
        409, "PRODUCT_ONBOARDING_SESSION_COMPLETED");
    }
    const original = await app.inject({ url: image.originalPreviewUrl, headers: reader });
    assert.deepEqual(original.rawPayload, png);
    assert.equal(original.headers["content-type"], "image/png");
    assert.equal(original.headers["cache-control"], "no-store");
    const thumbnail = await app.inject({ url: image.thumbnailPreviewUrl, headers: reader });
    assert.equal(thumbnail.headers["content-type"], "image/jpeg");
    assert.equal(thumbnail.headers["cache-control"], "no-store");
    assert.equal((await app.inject({ url: image.originalPreviewUrl, headers: admin })).statusCode, 404);
  }
});
