import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";
import { createSuiteStudioApp } from "@picagent/api/app";
import { resolveRequestActor, runWithRequestActor } from "@picagent/core/auth/request-actor";
import { ModelSettings, MemoryModelSettingsRepository } from "@picagent/core/model-settings";
import { createModelChannelNetwork } from "@picagent/core/providers/model-channel-network";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { createRoleSessions } from "./role-sessions-fixture.js";

const base = "/api/model-settings";
const channel = { name: "渠道", baseUrl: "https://gateway.test", apiKey: "key",
  models: [{ id: "model", capability: "vision", protocol: "openai-chat" }, { id: "model", capability: "image", protocol: "openai-images" }, { id: "model", capability: "video", protocol: "openai-videos" }] };

test("渠道保存、修改与模型发现拒绝非公网目标，包括混合 DNS 应答", async () => {
  const network = createModelChannelNetwork({ allowPrivateBaseUrl: false, lookup: async host => {
    assert.equal(host, "gateway.test");
    return [{ address: "1.1.1.1", family: 4 }, { address: "10.0.0.1", family: 4 }];
  } });
  const app = createSuiteStudioApp({ modelSettings: new ModelSettings(new MemoryModelSettingsRepository(), network),
    repository: new MemorySuiteRepository(), storage: new MemoryStorage() });
  const created = await app.request("POST", base + "/channels", { body: { ...channel, baseUrl: "https://1.1.1.1" } });
  assert.equal(created.status, 201);
  for (const host of ["localhost:11434", "a.LOCALHOST.", "mail.local.", "host.internal", "127.0.0.1:9000", "10.0.0.5:8000",
    "172.16.0.1", "192.168.1.1", "169.254.169.254", "[::1]:8080", "[::ffff:127.0.0.1]", "gateway.test"]) {
    for (const [method, path] of [["POST", "/channels"], ["PUT", "/channels/" + created.body.data.channels[0].id], ["POST", "/models"]]) {
      const response = await app.request(method, base + path, { body: { ...channel, baseUrl: "http://" + host } });
      assert.equal(response.status, 400, host + path);
      assert.equal(response.body.error.code, "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN");
    }
  }
});

test("三个账号分别调用个人渠道，新账号建档、生图、帮写和视频请求均不调用上游", async t => {
  const { service, reader, admin, addReader } = await createRoleSessions();
  const actors = [admin, reader, await addReader("second")];

  const prompts = new MemoryPromptRepository();
  const file = "prompt/normalized/viral-video-ai-write.md";
  const template = parseNormalizedPromptMarkdown(await readFile(file, "utf8"), file);
  await prompts.importRecords([template]);
  await prompts.publishVersion(template.templateVersionId);
  const cards = new MemoryProductCardRepository();
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).png().toBuffer();
  async function aiWriteInput(headers: { cookie: string }) {
    const actor = await resolveRequestActor(service, headers);
    const card = await runWithRequestActor(actor, () => cards.create({
      id: randomUUID(), fields: { ...emptyProductCardFields(), name: "杯" }, status: "published",
      sourceSessionId: null, revision: 1, images: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }));
    return { images: [png.toString("base64")], productCardId: card.id };
  }
  const inputs = await Promise.all(actors.map(aiWriteInput));
  const app = createSuiteStudioApp({ authService: service, productCardRepository: cards, promptRepository: prompts,
    modelSettings: new ModelSettings(new MemoryModelSettingsRepository(), createModelChannelNetwork({ lookup: async () => [{ address: "1.1.1.1", family: 4 }] })),
    repository: new MemorySuiteRepository(), storage: new MemoryStorage() });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(new Headers(init.headers).get("authorization") + "@" + new URL(url).hostname);
    return Response.json({ choices: [{ message: { content: "展示杯盖" } }] });
  });
  for (const [index, headers] of actors.entries()) {
    const saved = await app.request("POST", base + "/channels", { headers, body: { ...channel, baseUrl: `https://c${index}.test`, apiKey: "secret-" + index } });
    assert.equal(saved.status, 201);
    assert.doesNotMatch(JSON.stringify(saved.body), /secret-/);
    const ref = { channelId: saved.body.data.channels[0].id, modelId: "model" };
    assert.equal((await app.request("PATCH", base + "/preferences", { headers, body: { image: ref, vision: ref, video: ref } })).status, 200);
  }
  for (const [index, headers] of actors.entries()) {
    const response = await app.request("GET", base, { headers });
    assert.deepEqual(response.body.data.channels.map(c => [c.baseUrl, c.hasApiKey]), [[`https://c${index}.test`, true]]);
    assert.equal((await app.request("POST", "/api/viral-video/ai-write", { headers, body: inputs[index] })).status, 200);
  }
  const fresh = await addReader("fresh");
  const aiWrite = await aiWriteInput(fresh);
  const adminView = await app.request("GET", base, { headers: admin });
  const adminChannel = adminView.body.data.channels[0];
  for (const [method, path, body] of [
    ["POST", "/models", { channelId: adminChannel.id, baseUrl: adminChannel.baseUrl }],
    ["PUT", "/channels/" + adminChannel.id, channel],
    ["DELETE", "/channels/" + adminChannel.id, {}],
  ] as const) {
    assert.equal((await app.request(method, base + path, { headers: fresh, body })).status, 404);
  }
  assert.deepEqual((await app.request("GET", base, { headers: fresh })).body.data, { channels: [], preferences: { image: null, vision: null, video: null } });
  for (const [path, body] of [
    ["/api/product-onboarding/sessions", { message: "商品资料" }],
    ["/api/suites/one-click-generate", {}],
    ["/api/viral-video/ai-write", aiWrite],
    ["/api/viral-video", { productImages: aiWrite.images, market: "china", language: "zh-Hans", platformRatio: "douyin-9:16",
      durationSeconds: 5, resolution: "768P", creationMode: "viral_type", viralTypes: { demo: 1 } }],
  ] as const) {
    const reply = await app.request("POST", path, { headers: { ...fresh, "idempotency-key": randomUUID() }, body });
    assert.equal(reply.status, 503, JSON.stringify(reply.body));
    assert.match(reply.body.error.code, /_MODEL_NOT_CONFIGURED$/);
  }
  const added = await app.request("POST", base + "/channels", { headers: fresh, body: channel });
  const vision = { channelId: added.body.data.channels[0].id, modelId: "model" };
  await app.request("PATCH", base + "/preferences", { headers: fresh, body: { vision } });
  const noImage = await app.request("POST", "/api/suites/one-click-generate", { headers: { ...fresh, "idempotency-key": randomUUID() }, body: {} });
  assert.equal(noImage.status, 503);
  assert.equal(noImage.body.error.code, "IMAGE_MODEL_NOT_CONFIGURED");
  await prompts.retireVersion(template.templateVersionId);
  for (const [index, headers] of actors.entries()) {
    const result = await app.request("POST", "/api/viral-video/ai-write", { headers, body: inputs[index] });
    assert.equal(result.body.error.code, "PROMPT_TEMPLATE_NOT_FOUND");
    assert.equal(result.body.error.message, index === 0 ? "请前往模板库发布最新提示词模板" : "系统提示词模板暂未就绪，请联系管理员");
  }
  assert.deepEqual(calls, actors.map((_, i) => `Bearer secret-${i}@c${i}.test`));
});
