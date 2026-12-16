import http from "node:http";
import { once } from "node:events";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { parsePromptMarkdown } from "@picagent/core/prompt-library";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { waitUntil } from "./wait-until.js";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { runWithRequestActor } from "@picagent/core/auth/request-actor";
import { MemoryModelSettingsRepository, ModelSettings, normalizeModelSettingsState, type ModelSettingsState } from "@picagent/core/model-settings";
import { defaultVideoOptions, inferModelProtocol, resolveImageSize, resolveModelSpec, type ModelChannelInput } from "@picagent/shared/model-settings";

const path = "/api/model-settings";
const channel = {
  name: "测试渠道",
  baseUrl: "http://127.0.0.1:9999/v1",
  apiKey: "test-secret",
  models: [{ id: "shared-model", capability: "image", protocol: "openai-images" }],
} satisfies ModelChannelInput;

function setup(state: ModelSettingsState = { channels: [], preferences: { image: null, vision: null, video: null } }) {
  const settings = new ModelSettings({
    read: async () => structuredClone(state),
    update: async (change) => { state = change(structuredClone(state)); return structuredClone(state); },
  });
  const createApp = () => createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), modelSettings: settings });
  return { api: createApp(), settings, createApp };
}

// 此文件的模型网关是本地 HTTP 测试桩。
process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "true";

test("HTTP settings writes require JSON and disable caching for both errors and success", async t => {
  const { api } = setup();
  t.after(() => api.dispose());
  const url = path + "/channels";
  const payload = Buffer.from(JSON.stringify(channel));
  for (const headers of [{}, { "content-type": "text/plain" }]) {
    const result = await api.fastify.inject({ method: "POST", url, headers, payload });
    assert.equal(result.statusCode, 415);
    assert.equal(result.json().error.code, "UNSUPPORTED_MEDIA_TYPE");
    assert.equal(result.headers["cache-control"], "no-store");
  }
  const result = await api.fastify.inject({ method: "POST", url, headers: { "content-type": "application/json; charset=utf-8" }, payload });
  assert.equal(result.statusCode, 201);
  assert.equal(result.headers["cache-control"], "no-store");
});

test("maintains shared channels and keeps saved credentials out of responses", async () => {
  const { api, createApp } = setup();
  const created = await api.request("POST", path + "/channels", { body: channel });
  assert.equal(created.status, 201);
  assert.doesNotMatch(JSON.stringify(created.body), /test-secret/);
  const id = created.body.data.channels[0].id;
  const restored = await createApp().request("GET", path);
  assert.equal(restored.body.data.channels[0].hasApiKey, true);
  assert.doesNotMatch(JSON.stringify(restored.body), /test-secret/);
  const endpoint = path + "/channels/" + id;
  assert.equal((await api.request("PUT", endpoint, { body: { ...channel, baseUrl: "http://127.0.0.1:9998", apiKey: "" } })).status, 400);
  assert.equal((await api.request("PUT", endpoint, { body: { ...channel, name: "重命名", apiKey: "" } })).body.data.channels[0].name, "重命名");
  assert.equal((await api.request("DELETE", endpoint)).body.data.channels.length, 0);
});

test("discovers unique model IDs using the draft endpoint without saving the channel", async (t) => {
  const { api } = setup();
  const calls: Array<[string | undefined, string | undefined, string | undefined]> = [];
  const upstream = http.createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.authorization]);
    if (req.url === "/unsupported/models") return res.writeHead(404).end();
    if (req.url === "/redirect/models") return res.writeHead(302, { location: "/v1/models" }).end();
    if (req.url === "/reflected/models") return res.end(JSON.stringify({ data: [{ id: req.headers.authorization }] }));
    return res.end(JSON.stringify({ data: [{ id: "image-test" }, { id: "vision-test" }, { id: "image-test" }] }));
  }).listen(0, "127.0.0.1");
  t.after(() => upstream.close());
  await once(upstream, "listening");
  const address = upstream.address();
  assert.ok(address && typeof address !== "string");
  const root = `http://127.0.0.1:${address.port}`;
  const discover = (baseUrl: string, apiKey: string, channelId?: string) =>
    api.request("POST", path + "/models", { body: { baseUrl, apiKey, channelId } });

  const draft = await discover(root, "draft-token");
  assert.equal(draft.status, 200);
  assert.deepEqual(draft.body.data, { modelIds: ["image-test", "vision-test"] });
  assert.deepEqual((await api.request("GET", path)).body.data.channels, []);
  const saved = await api.request("POST", path + "/channels", { body: { ...channel, baseUrl: `${root}/gateway/v2`, apiKey: "stored-token" } });
  const channelId = saved.body.data.channels[0].id;
  assert.deepEqual((await discover(`${root}/gateway/v2/`, "", channelId)).body.data, draft.body.data);
  assert.equal((await discover(`${root}/elsewhere`, "", channelId)).status, 400);
  assert.equal((await discover(`${root}/unsupported`, "draft-token")).body.error.code, "MODEL_LIST_UNSUPPORTED");
  assert.equal((await discover(`${root}/redirect`, "draft-token")).status, 502);
  const reflected = await discover(`${root}/reflected`, "draft-token");
  assert.equal(reflected.body.error.code, "INVALID_MODEL_LIST");
  assert.doesNotMatch(JSON.stringify(reflected.body), /draft-token/);
  assert.deepEqual(calls, [
    ["GET", "/v1/models", "Bearer draft-token"],
    ["GET", "/gateway/v2/models", "Bearer stored-token"],
    ["GET", "/unsupported/models", "Bearer draft-token"],
    ["GET", "/redirect/models", "Bearer draft-token"],
    ["GET", "/reflected/models", "Bearer draft-token"],
  ]);
  assert.deepEqual((await api.request("GET", path)).body.data.channels[0].models, channel.models);
});

test("base refinement uses the selected channel, retains its source, and switches for new submissions", async (t) => {
  const { settings } = setup();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const calls: Array<{ url: string | undefined; key: string | undefined; multipart: string }> = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ url: req.url, key: req.headers.authorization, multipart: Buffer.concat(chunks).toString() });
    res.end(JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }));
  }).listen(0, "127.0.0.1");
  t.after(() => upstream.close());
  await once(upstream, "listening");
  const address = upstream.address();
  assert.ok(address && typeof address !== "string");
  const gatewayUrl = `http://127.0.0.1:${address.port}`;
  const prompts = new MemoryPromptRepository();
  const [version] = await prompts.importRecords(parsePromptMarkdown("### 产品图转干净产品底图返修提示词\n\n```plain\n白底精修\n```", "prompt.md"));
  await prompts.publishVersion(version.templateVersionId);
  const api = createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), modelSettings: settings, promptRepository: prompts });
  const suite = await api.request("POST", "/api/suites", { body: { name: "白底精修" } });
  const uploaded = await api.upload(suite.body.data.id, { bytes: png, filename: "product.png", mimeType: "image/png" });
  const imagePath = `/api/suites/${suite.body.data.id}/input-images/${uploaded.body.data.id}`;
  const submit = (key: string) => api.request("POST", imagePath + "/base-generation", { headers: { "idempotency-key": key }, body: { templateVersionId: version.templateVersionId } });
  assert.match((await submit("missing")).body.error.message, /偏好设置.*生图/);

  const add = (prefix: string, key: string) => api.request("POST", path + "/channels", { body: { ...channel, name: prefix, baseUrl: gatewayUrl + prefix, apiKey: key } });
  const first = (await add("/first/v1", "old-token")).body.data.channels[0].id;
  const second = (await add("/second/v1", "new-token")).body.data.channels[1].id;
  const saved = await api.request("PUT", path + "/channels/" + second, {
    body: { ...channel, name: "/second/v1", baseUrl: gatewayUrl + "/second/v1", apiKey: "replacement-token" },
  });
  assert.equal(saved.status, 200);
  assert.doesNotMatch(JSON.stringify(saved.body), /replacement-token/);
  const select = (channelId: string) => api.request("PATCH", path + "/preferences", { body: { image: { channelId, modelId: "shared-model" } } });
  assert.equal((await select(first)).status, 200);
  assert.equal((await api.request("DELETE", path + "/channels/" + first)).status, 409);
  assert.equal((await submit("first")).status, 202);
  assert.equal((await select(second)).status, 200);
  const historyWithVersions = (count: number) => waitUntil(
    async () => (await api.request("GET", imagePath + "/base-versions")).body.data,
    (data) => data.versions.length === count, 5000,
  );
  await historyWithVersions(1);
  assert.equal((await submit("second")).status, 202);
  const history = await historyWithVersions(2);
  assert.equal(history.versions.length, 2);
  assert.deepEqual(history.attempts.map((attempt) => attempt.channel.channelId).sort(), [first, second].sort());
  assert.deepEqual(calls.map(({ url, key }) => [url, key]).sort(), [["/first/v1/images/edits", "Bearer old-token"], ["/second/v1/images/edits", "Bearer replacement-token"]]);
  assert.ok(calls.every(({ multipart }) => multipart.includes("shared-model") && multipart.includes('name="image"')));
});

test("updates image and vision default preferences independently and protects their channel models", async () => {
  const { api } = setup();
  const first = await api.request("POST", path + "/channels", { body: channel });
  const second = await api.request("POST", path + "/channels", { body: {
    ...channel, name: "兼容文本渠道", models: [{ id: "shared-model", capability: "vision", protocol: "openai-chat" }],
  } });
  const image = { channelId: first.body.data.channels[0].id, modelId: "shared-model" };
  const vision = { channelId: second.body.data.channels[1].id, modelId: "shared-model" };
  const preferences = (body: unknown) => api.request("PATCH", path + "/preferences", { body });
  assert.equal((await preferences({ image: vision })).status, 400);
  assert.equal((await preferences({ image })).status, 200);
  assert.deepEqual((await preferences({ vision })).body.data.preferences, { image, vision, video: null });

  const imageChannelPath = path + "/channels/" + image.channelId;
  const removeAbility = await api.request("PUT", imageChannelPath, {
    body: { ...channel, apiKey: "", models: [{ id: "shared-model", capability: "vision", protocol: "openai-chat" }] },
  });
  assert.equal(removeAbility.status, 409);
  assert.match(removeAbility.body.error.message, /切换或清除默认生图模型/);
  assert.equal((await api.request("PUT", imageChannelPath, { body: { ...channel, models: [] } })).status, 409);
  assert.equal((await api.request("DELETE", imageChannelPath)).status, 409);

  assert.deepEqual((await preferences({ image: null })).body.data.preferences, { image: null, vision, video: null });
  assert.equal((await api.request("DELETE", imageChannelPath)).status, 200);
});

test("sets, resolves and clears a video default, and protects it when editing channels", async () => {
  const { api, settings } = setup();
  const models = [...channel.models, { id: "movie", capability: "video", protocol: "openai-videos" }];
  const created = await api.request("POST", path + "/channels", { body: { ...channel, models } });
  assert.equal(created.status, 201);
  const channelId = created.body.data.channels[0].id;
  const endpoint = path + "/channels/" + channelId;
  const select = (video: unknown) => api.request("PATCH", path + "/preferences", { body: { video } });
  const ref = { channelId, modelId: "movie" };
  const invalid = await select({ channelId, modelId: "shared-model" });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, "INVALID_DEFAULT_MODEL");
  assert.deepEqual((await select(ref)).body.data.preferences, { image: null, vision: null, video: ref });
  assert.equal((await settings.resolve("video"))?.apiKey, channel.apiKey);
  assert.equal((await settings.resolve("video"))?.model, ref.modelId);
  const edited = await api.request("PUT", endpoint, { body: { ...channel, models: [{ id: "movie", capability: "vision", protocol: "openai-chat" }, { id: "movie", capability: "video", protocol: "openai-videos" }] } });
  assert.equal(edited.status, 200);
  for (const response of [
    await api.request("PUT", endpoint, { body: { ...channel, models: [{ id: "movie", capability: "vision", protocol: "openai-chat" }] } }),
    await api.request("DELETE", endpoint),
  ]) {
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, "INVALID_DEFAULT_MODEL");
    assert.equal(response.body.error.message, "请先在偏好设置中切换或清除默认视频模型");
  }
  assert.deepEqual((await select(null)).body.data.preferences, { image: null, vision: null, video: null });
  assert.equal(await settings.resolve("video"), null);
  assert.equal((await api.request("DELETE", endpoint)).status, 200);
});

test("reads stored preferences from before video was introduced", async () => {
  const image = { channelId: "legacy", modelId: "shared-model" };
  const legacy: ModelSettingsState = {
    channels: [{ ...channel, id: image.channelId }],
    preferences: { image, vision: null, video: null },
  };
  Reflect.deleteProperty(legacy.preferences, "video");
  const { api, settings } = setup(legacy);
  assert.deepEqual((await api.request("GET", path)).body.data.preferences, { image, vision: null, video: null });
  assert.equal((await settings.resolve("image"))?.model, image.modelId);
  assert.equal(await settings.resolve("video"), null);
  const patch = await api.request("PATCH", path + "/preferences", { body: { vision: null } });
  assert.equal(patch.body.data.preferences.video, null);
});

test("旧 JSON 按能力拆行，保留旧文本调用方式和已选协议，丢弃规格且重复规范化不变", async () => {
  const ref = { channelId: "legacy", modelId: "gemini-3-pro-image-preview" };
  const legacy = {
    channels: [{ ...channel, id: ref.channelId, protocol: "openai-compatible", models: [
      { id: ref.modelId, capabilities: ["vision", "image", "image", "video"] as const,
        imageOptions: { sizes: ["1K"] }, videoOptions: { durations: [42] } },
      { id: "claude-test", capability: "vision" as const, protocol: "openai-responses" as const },
    ] }], preferences: { vision: ref, image: ref },
  };
  const expected = [
    { id: ref.modelId, capability: "vision", protocol: "openai-chat" },
    { id: ref.modelId, capability: "image", protocol: "gemini-generate-content" },
    { id: ref.modelId, capability: "video", protocol: "openai-videos" },
    { id: "claude-test", capability: "vision", protocol: "openai-responses" },
  ];
  const normalized = normalizeModelSettingsState(legacy);
  assert.deepEqual(normalized.channels[0].models, expected);
  assert.deepEqual(normalizeModelSettingsState(normalized), normalized);
  assert.ok(!("protocol" in normalized.channels[0]));
  assert.ok("imageOptions" in legacy.channels[0].models[0]);
  await runWithRequestActor({ kind: "offline_test" }, async () => {
    const repository = new MemoryModelSettingsRepository(legacy);
    const settings = new ModelSettings(repository);
    assert.deepEqual(await repository.read(), normalized);
    assert.equal((await settings.resolve("vision"))?.protocol, "openai-chat");
    assert.deepEqual((await settings.resolve("image"))?.imageOptions?.sizes, ["1K", "2K", "4K"]);
    await settings.updatePreferences({ video: ref });
    assert.deepEqual((await settings.resolve("video"))?.videoOptions, defaultVideoOptions("unknown"));
    assert.deepEqual((await repository.read()).channels[0].models, expected);
    assert.doesNotMatch(JSON.stringify(await settings.read()), /test-secret|imageOptions|videoOptions/);
  });
});

test("推断仅用于新模型，文本按家族推荐，视频统一使用 openai-videos", () => {
  for (const [id, expected] of [
    ["claude-sonnet", "anthropic-messages"], ["Gemini-pro", "gemini-generate-content"],
    ["GPT-5", "openai-responses"], ["codex-mini", "openai-responses"],
    ["my-claude", "openai-chat"], ["deepseek-flash", "openai-chat"],
  ]) assert.equal(inferModelProtocol(id, "vision", channel.baseUrl), expected);
  assert.equal(inferModelProtocol("grok-imagine-video", "video", channel.baseUrl), "openai-videos");
});

test("同渠道同 ID 的不同能力独立保存与解析，显式协议优先于推断", async () => {
  const { api, settings } = setup();
  const id = "gpt-image-2.5-flare-special";
  const models = [
    { id, capability: "vision", protocol: "anthropic-messages" },
    { id, capability: "image", protocol: "async-image-task" },
    { id, capability: "video", protocol: "openai-videos" },
  ];
  const created = await api.request("POST", path + "/channels", { body: { ...channel, models } });
  assert.equal(created.status, 201);
  const saved = created.body.data.channels[0];
  assert.deepEqual(saved.models, models);
  const ref = { channelId: saved.id, modelId: id };
  await settings.updatePreferences({ image: ref, vision: ref, video: ref });
  const image = await settings.resolve("image");
  assert.equal(image?.protocol, "async-image-task");
  assert.deepEqual(image?.imageOptions, {
    sizes: ["1K", "2K", "4K"], aspectRatios: ["1:1", "2:3", "3:2", "3:4", "4:3", "16:9", "9:16"], sizeMode: "pixels",
  });
  assert.equal((await settings.resolve("vision"))?.protocol, "anthropic-messages");
  assert.equal((await settings.resolve("video"))?.protocol, "openai-videos");
  const blocked = await api.request("PUT", path + "/channels/" + saved.id, { body: { ...channel, models: models.slice(1) } });
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error.message, /默认文本模型/);
});

test("HTTP 和直接保存均拒绝预留协议、错误能力、重复行及手填规格", async () => {
  const { api, settings } = setup();
  const [model] = channel.models;
  for (const [models, code] of [
    ...["grok-videos", "volcengine-ark"].map(protocol => [[{ ...model, capability: "video", protocol }], "MODEL_PROTOCOL_NOT_AVAILABLE"]),
    [[{ ...model, protocol: "openai-chat" }], "MODEL_PROTOCOL_CAPABILITY_MISMATCH"],
    [[{ ...model, protocol: "bogus" }], "INVALID_CHANNEL_MODELS"],
    [[model, { ...model, id: " shared-model ", protocol: "dashscope-images" }], "INVALID_CHANNEL_MODELS"],
    [[{ ...model, imageOptions: {} }], "INVALID_CHANNEL_MODELS"],
    [[{ ...model, videoOptions: {} }], "INVALID_CHANNEL_MODELS"],
    [[{ id: model.id, capabilities: ["image"] }], "INVALID_CHANNEL_MODELS"],
  ] as const) {
    const body = { ...channel, models };
    const response = await api.request("POST", path + "/channels", { body });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, code);
    await assert.rejects(settings.saveChannel(body as ModelChannelInput), { code });
  }
  assert.deepEqual((await settings.read()).channels, []);
});

test("pixel conversion maps seven aspect ratios at 1K, 2K and 4K", () => {
  const cases = [
    ["1:1", "1024x1024", "2048x2048", "2880x2880"],
    ["2:3", "1024x1536", "2048x3072", "2880x4320"],
    ["3:2", "1536x1024", "3072x2048", "4320x2880"],
    ["3:4", "1024x1360", "2048x2736", "2880x3840"],
    ["4:3", "1360x1024", "2736x2048", "3840x2880"],
    ["16:9", "1824x1024", "3648x2048", "5120x2880"],
    ["9:16", "1024x1824", "2048x3648", "2880x5120"],
  ];
  for (const [ratio, ...pixels] of cases) {
    assert.deepEqual(["1K", "2K", "4K"].map((size) => resolveImageSize(size, ratio, "pixels")), pixels, ratio);
  }
  assert.equal(resolveImageSize("2K", "3:4", "tier"), "2K");
  assert.throws(() => resolveImageSize("8K", "1:1", "pixels"), /IMAGE_SIZE_UNSUPPORTED/);
  assert.throws(() => resolveImageSize("1K", "0:1", "pixels"), /IMAGE_SIZE_UNSUPPORTED/);
});

test("video defaults match official models and the unknown model fallback", () => {
  const common = {
    durations: Array.from({ length: 12 }, (_, index) => index + 4), resolutions: ["720p"], aspectRatios: ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9"],
    maxReferenceImages: 9, maxReferenceVideos: 3, supportsAudioToggle: true, requiresPublicMediaUrl: "all_media",
  };
  const fullHD = ["720p", "1080p"];
  for (const [id, overrides] of [
    ["MiniMax-H3", { durations: [5, 8, 10, 15], resolutions: ["768P"], supportsAudioToggle: false, requiresPublicMediaUrl: "videos_only" }],
    ["doubao-seedance-2-5-260628", { durations: Array.from({ length: 27 }, (_, index) => index + 4), resolutions: fullHD, maxReferenceImages: 30, maxReferenceVideos: 10 }],
    ["doubao-seedance-2-0-260128", { resolutions: fullHD }],
    ["doubao-seedance-2-0-fast-260128", {}], ["doubao-seedance-2-0-mini-260615", {}],
    ["unknown", { durations: [5, 8, 10, 15], aspectRatios: ["9:16", "16:9", "1:1"] }],
  ] as const) assert.deepEqual(defaultVideoOptions(id), { ...common, ...overrides }, id);
});

test("目录按版本和协议提供独立规格，未知别名回退到协议默认值", () => {
  const image = (id: string) => resolveModelSpec(id, "image", "openai-images").imageOptions;
  assert.deepEqual(image("grok-imagine-image-2.0").sizes, ["1K", "2K"]);
  assert.deepEqual(image("gemini-3.1-flash-lite-image-preview").sizes, ["1K"]);
  assert.deepEqual(image("gpt-image-2.6-sunburst-special").sizes, ["1K", "2K", "4K"]);
  assert.deepEqual(image("alias"), { sizes: ["1K"], aspectRatios: ["1:1"], sizeMode: "tier" });
  assert.deepEqual(resolveModelSpec("alias", "image", "dashscope-images").imageOptions, image("qwen-image-2.1-pro"));
  assert.deepEqual(resolveModelSpec("alias", "image", "gemini-generate-content").imageOptions, image("gemini-nano-banana-3"));
  assert.deepEqual(resolveModelSpec("gemini-3-pro-image", "vision", "gemini-generate-content"), {});
  const magi = defaultVideoOptions("MAGI-2");
  assert.deepEqual(magi.resolutions, ["1080p"]);
  assert.deepEqual(magi.durations, Array.from({ length: 27 }, (_, index) => index + 4));
  assert.equal(magi.maxReferenceImages, 10);
  assert.equal(magi.maxReferenceVideos, 5);
  assert.equal(magi.supportsAudioToggle, true);
  magi.durations.pop();
  assert.equal(defaultVideoOptions("magi-2").durations.at(-1), 30);
  const wan = defaultVideoOptions("wan3.0-image-prime-720p");
  assert.deepEqual(wan.resolutions, ["720p"]);
  assert.deepEqual(defaultVideoOptions("wan3.0-video-1080p").resolutions, ["1080p"]);
  assert.equal(wan.maxReferenceVideos, 0);
  assert.equal(wan.aspectRatios.includes("21:9"), false);
  assert.deepEqual(wan.durations, Array.from({ length: 29 }, (_, index) => index + 2));
});

test("模型列表超过 4 MiB 时取消响应流，对声明长度与分块传输均生效", async t => {
  const { api } = setup();
  for (const declared of [true, false]) {
    let cancelled = false;
    const chunk = new Uint8Array(1024 * 1024);
    const response = new Response(new ReadableStream({
      pull(controller) { controller.enqueue(chunk); },
      cancel() { cancelled = true; },
    }), { headers: declared ? { "content-length": String(5 * chunk.length) } : {} });
    const fetch = t.mock.method(globalThis, "fetch", async () => response);
    const result = await api.request("POST", path + "/models", { body: channel });
    assert.equal(result.status, 502);
    assert.equal(result.body.error.code, "MODEL_LIST_TOO_LARGE");
    assert.equal(cancelled, true);
    fetch.mock.restore();
  }
});
