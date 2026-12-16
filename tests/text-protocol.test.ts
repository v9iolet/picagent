import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { runWithRequestActor } from "@picagent/core/auth/request-actor";
import { MemoryModelSettingsRepository, ModelSettings } from "@picagent/core/model-settings";
import { DashScopeLlmClient } from "@picagent/core/providers/dashscope-llm-client";
import { DashScopeOcrProvider } from "@picagent/core/providers/dashscope-ocr-provider";
import { requestText, type TextInput } from "@picagent/core/providers/text-protocol";
import { createModelResolvers } from "@picagent/core/services/model-resolvers";
import type { TextProtocol } from "@picagent/shared/model-settings";

const credential = randomUUID();
const model = "custom-model";
const system = "只返回 JSON";
const prompt = "描述产品";
const bytes = Buffer.from("假图片");
const data = bytes.toString("base64");
const url = `data:image/png;base64,${data}`;
const output = { name: "水杯" };
const content = JSON.stringify(output);
const first = content.slice(0, -3);
const last = content.slice(-3);
const usage = { input: 9, output: 4 };
const tokens = { input_tokens: 9, output_tokens: 4 };
const plan = {
  templateVersionId: "template", templateBody: system, userPrompt: prompt, dynamicInput: {}, humanInput: {}, chunks: [],
  inputImageIds: ["image"], baseVersionIds: [],
  visionImages: [{ id: "image", sourceKind: "original" as const, sourceVersionId: null, bytes, mimeType: "image/png" }],
};

function input(baseUrl: string, protocol: TextProtocol, stream: boolean): TextInput {
  return {
    baseUrl, protocol, model, system, temperature: 0, format: "json", stream,
    user: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url } }],
  };
}

async function gateway(context: TestContext, respond: (response: ServerResponse) => void) {
  const env = process.env;
  process.env = { ...env, MODEL_ALLOW_PRIVATE_BASE_URL: "true", MODEL_ARCHIVE_MODE: "off" };
  const calls: Array<{ path: string; method?: string; bearer: boolean; anthropic: boolean; google: boolean; body: unknown }> = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { headers } = request;
    calls.push({
      path: request.url!.replaceAll(credential, "[redacted]"), method: request.method,
      bearer: headers.authorization === `Bearer ${credential}`,
      anthropic: headers["x-api-key"] === credential && headers["anthropic-version"] === "2023-06-01",
      google: headers["x-goog-api-key"] === credential,
      body: JSON.parse(Buffer.concat(chunks).toString().replaceAll(credential, "[redacted]")),
    });
    respond(response);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    process.env = env;
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { calls, baseUrl: `http://127.0.0.1:${address.port}` };
}

function sendEvents(response: ServerResponse, frames: unknown[]) {
  response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
  const wire = frames.map(frame => typeof frame === "string" ? frame : `data: ${JSON.stringify(frame)}`).join("\r\n\r\n");
  const buffer = Buffer.from(`: ping\r\n\r\n${wire}\r\n\r\n`);
  const split = Math.max(1, buffer.indexOf("水") + 1);
  response.write(buffer.subarray(0, split));
  setImmediate(() => response.end(buffer.subarray(split)));
}

const chatTokens = { prompt_tokens: 9, completion_tokens: 4 };
const geminiTokens = { promptTokenCount: 9, candidatesTokenCount: 4 };
const responseOutput = [{ type: "message", content: [{ type: "output_text", text: content }] }];
const cases: Array<{ protocol: TextProtocol; path: string; body: object; events: unknown[]; reply: object }> = [
  {
    protocol: "openai-chat", path: "/v1/chat/completions",
    body: { model, temperature: 0, response_format: { type: "json_object" }, messages: [
      { role: "system", content: system }, { role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url } }] },
    ] },
    events: [
      { choices: [{ delta: { reasoning_content: "跳过" } }] }, { choices: [{ delta: { content: first } }] },
      { choices: [{ delta: { content: last }, finish_reason: "stop" }] }, { choices: [], usage: chatTokens }, "data: [DONE]",
    ],
    reply: { choices: [{ message: { content } }], usage: chatTokens },
  },
  {
    protocol: "openai-responses", path: "/v1/responses",
    body: { model, instructions: system, text: { format: { type: "json_object" } }, input: [
      { role: "user", content: [
        { type: "input_text", text: prompt }, { type: "input_image", image_url: url },
        { type: "input_text", text: "请仅返回合法 JSON 对象。" },
      ] },
    ] },
    events: [
      { type: "response.reasoning_text.delta", delta: "跳过" }, { type: "response.output_text.delta", delta: first },
      `event: response.output_text.delta\ndata: {\ndata: "delta":${JSON.stringify(last)}}`,
      { type: "response.completed", response: { output: responseOutput, usage: tokens } },
    ],
    reply: { output: [{ type: "reasoning" }, ...responseOutput], usage: tokens },
  },
  {
    protocol: "anthropic-messages", path: "/v1/messages",
    body: { model, max_tokens: 8192, system: `${system}\n只返回一个合法 JSON 对象，不要使用 Markdown 或附加说明。`,
      messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image", source: { type: "base64", media_type: "image/png", data } }] }],
    },
    events: [
      { type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } },
      { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "跳过" } },
      { type: "content_block_start", content_block: { type: "text", text: "" } },
      ...[first, last].map(text => ({ type: "content_block_delta", delta: { type: "text_delta", text } })),
      { type: "message_delta", usage: { output_tokens: 4 } }, { type: "message_stop" },
    ],
    reply: { content: [{ type: "thinking" }, { type: "text", text: " \n```json\n" + content + "\n```\n " }], usage: tokens },
  },
  {
    protocol: "gemini-generate-content", path: `/v1beta/models/${model}:generateContent`,
    body: { systemInstruction: { parts: [{ text: system }] }, generationConfig: { temperature: 0, responseMimeType: "application/json" },
      contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: "image/png", data } }] }],
    },
    events: [
      { candidates: [{ content: { parts: [{ thought: true, text: "跳过" }, { text: first }] } }] },
      { candidates: [{ content: { parts: [{ text: last }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, thoughtsTokenCount: 1 } },
    ],
    reply: { candidates: [{ content: { parts: [{ text: first }, { text: last }] } }], usageMetadata: geminiTokens },
  },
];

for (const { protocol, path, body, events, reply } of cases) {
  test(`${protocol}：原生图片、JSON、流式和非流式正文及用量`, async context => {
    let stream = false;
    const { calls, baseUrl } = await gateway(context, response => {
      if (stream) sendEvents(response, events);
      else response.end(JSON.stringify(reply));
    });
    const request = input(`${baseUrl}/v1/`, protocol, false);
    const result = await requestText(request, credential, AbortSignal.timeout(5000));
    assert.deepEqual(result.parsed, output);
    assert.deepEqual(result.usage, usage);
    const google = protocol === "gemini-generate-content";
    const expected = { method: "POST", path, bearer: true, anthropic: protocol === "anthropic-messages", google, body };
    assert.deepEqual(calls[0], expected);
    stream = true;
    const streamed = await requestText({ ...request, stream }, credential, AbortSignal.timeout(5000));
    assert.deepEqual(streamed.usage, usage);
    assert.deepEqual(streamed.parsed, output);
    const modelSettings = new ModelSettings(new MemoryModelSettingsRepository({
      channels: [{ id: "channel", name: "test", baseUrl, apiKey: credential, models: [{ id: model, capability: "vision", protocol }] }],
      preferences: { vision: { channelId: "channel", modelId: model } },
    }));
    const client = await runWithRequestActor({ kind: "offline_test" }, () => createModelResolvers({ modelSettings }).resolveVision());
    assert.ok(client);
    assert.deepEqual(await client.generatePlan({ ...plan, flow: "viral-video-script" }), output);
    for (const call of calls.slice(1)) assert.deepEqual(call, {
      ...expected, path: google ? path.replace(":generateContent", ":streamGenerateContent?alt=sse") : path,
      body: { ...body, ...(!google && { stream }), ...(protocol === "openai-chat" && { stream_options: { include_usage: true } }) },
    });
    stream = false;
    const text = await requestText({ ...request, format: "text", system: "帮写卖点" }, credential, AbortSignal.timeout(5000));
    assert.equal(text.parsed, text.content);
    assert.match(text.content, /水杯/);
    const plain = JSON.stringify(calls.at(-1)?.body);
    assert.match(plain, /帮写卖点/);
    assert.doesNotMatch(plain, /json/i);
  });

  test(`${protocol}：HTTP 错误、超时和断流不返回半截结果`, async context => {
    let status = 401;
    const { baseUrl } = await gateway(context, response => {
      if (status === 200) sendEvents(response, events.slice(0, protocol === "gemini-generate-content" ? 1 : 2));
      else if (status === 0) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(": ping\n\n");
      } else response.writeHead(status).end(credential);
    });
    const request = input(`${baseUrl}/v1`, protocol, true);
    for (status of [401, 503, 200, 0]) {
      const code = status === 0 ? "TIMEOUT" : status === 200 ? "INVALID_HTTP_RESPONSE" : `HTTP_${status}`;
      await assert.rejects(requestText(request, credential, AbortSignal.timeout(status === 0 ? 70 : 5000)), { message: `LLM_${code}` });
    }
  });
}

test("Responses 仅在用户文本没有提及 JSON 时补充格式要求", async context => {
  const { calls, baseUrl } = await gateway(context, response => response.end(JSON.stringify({ output: responseOutput })));
  const request = input(baseUrl, "openai-responses", false);
  const text = "请按 Json 格式回答";
  await requestText({ ...request, user: prompt }, credential, AbortSignal.timeout(5000));
  await requestText({ ...request, user: [{ type: "text", text: prompt }, { type: "text", text }] }, credential, AbortSignal.timeout(5000));
  assert.deepEqual(calls.map(call => (call.body as { input: unknown }).input), [
    [{ role: "user", content: [{ type: "input_text", text: prompt }, { type: "input_text", text: "请仅返回合法 JSON 对象。" }] }],
    [{ role: "user", content: [{ type: "input_text", text: prompt }, { type: "input_text", text }] }],
  ]);
});

test("Gemini 直连 Google AI Studio 时仅使用 x-goog-api-key 鉴权", async context => {
  let hasBearer = false;
  let hasGoogleKey = false;
  context.mock.method(globalThis, "fetch", async (_url: URL, options: RequestInit) => {
    const headers = new Headers(options.headers);
    hasBearer = headers.has("authorization");
    hasGoogleKey = headers.get("x-goog-api-key") === credential;
    return Response.json({ candidates: [{ content: { parts: [{ text: content }] } }] });
  });
  const request = input("https://generativelanguage.googleapis.com/v1beta", "gemini-generate-content", false);
  await requestText(request, credential, AbortSignal.timeout(5000));
  assert.ok(hasGoogleKey);
  assert.ok(!hasBearer);
});

test("Gemini OCR 使用配置的路径前缀，翻译和 AI 帮写分别请求 JSON 和纯文本", async context => {
  const replies = [JSON.stringify({ blocks: [] }), JSON.stringify({ translations: [{ id: "word", translatedText: "Cup" }] }), "杯子"];
  const { calls, baseUrl } = await gateway(context, response => {
    response.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: replies.shift() }] } }] }));
  });
  const options = [`${baseUrl}/proxy/v1beta/openai/`, credential, `models/${model}`, 5000, undefined, "gemini-generate-content"] as const;
  const ocr = new DashScopeOcrProvider(...options);
  assert.deepEqual(await ocr.recognize({ bytes, mimeType: "image/png", width: 1, height: 1 }), { blocks: [] });
  const client = new DashScopeLlmClient(...options);
  assert.deepEqual(await client.translateTexts({ targetLanguage: "英语", items: [{ id: "word", text: "杯子" }] }),
    [{ id: "word", originalText: "杯子", translatedText: "Cup" }]);
  assert.equal(await client.generateAplusAiWrite(plan), "杯子");
  for (const call of calls) assert.equal(call.path, `/proxy/v1beta/models/${model}:generateContent`);
  assert.deepEqual(calls.map(call => (call.body as { generationConfig: unknown }).generationConfig), [
    { temperature: 0, responseMimeType: "application/json" }, { temperature: 0.1, responseMimeType: "application/json" }, { temperature: 0 },
  ]);
});

test("上游错误、跨帧回显和签名链接不进入日志、错误或归档", async context => {
  const signature = randomUUID();
  const link = `https://example.test/asset?signature=${signature}`;
  const privateValues = [credential, signature, data];
  const safe = (value: string) => privateValues.every(secret => !value.includes(secret));
  const logs: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  context.mock.method(process.stdout, "write", (chunk: string | Uint8Array) => {
    if (typeof chunk !== "string" || !chunk.includes("model.")) return originalWrite(chunk);
    logs.push(chunk);
    return true;
  });
  const delta = (text: string) => ({ type: "response.output_text.delta", delta: text });
  const complete = { type: "response.completed", response: { usage: tokens } };
  const replies: Array<(response: ServerResponse) => void> = [
    response => response.writeHead(503).end(credential + link),
    response => sendEvents(response, [delta(content), { type: "response.failed", response: { error: { message: link } } }]),
    response => sendEvents(response, [delta(credential.slice(0, 10)), delta(credential.slice(10)), complete]),
    response => sendEvents(response, [delta(link), complete]),
    response => sendEvents(response, [delta(JSON.stringify({ link, [link]: true })), complete]),
  ];
  const { baseUrl } = await gateway(context, response => replies.shift()!(response));
  const directory = await mkdtemp(join(tmpdir(), "text-archive-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  process.env.MODEL_ARCHIVE_MODE = "metadata";
  process.env.MODEL_ARCHIVE_DIR = directory;
  const client = new DashScopeLlmClient(`${baseUrl}/v1`, credential, model, 5000, undefined, "openai-responses");
  for (const code of ["LLM_HTTP_503", "LLM_INVALID_HTTP_RESPONSE", "LLM_INVALID_HTTP_RESPONSE", "LLM_INVALID_JSON_RESPONSE"]) {
    await assert.rejects(client.generatePlan(plan), (error: Error) => error.message === code && safe(String(error.stack)));
  }
  const result = await client.generatePlan({ ...plan, userPrompt: link }) as { link: string };
  assert.ok(result.link === link);
  assert.equal(logs.length, 5);
  assert.ok(logs.every(safe));
  const files = (await readdir(directory, { recursive: true })).filter(path => path.endsWith(".json"));
  assert.equal(files.length, 10);
  for (const path of files) assert.ok(safe(await readFile(join(directory, path), "utf8")));
});

test("不跟随重定向，禁止私网时连本地模拟渠道也不能访问", async context => {
  const { calls, baseUrl } = await gateway(context, response => response.writeHead(307, { location: "/other" }).end());
  const request = input(`${baseUrl}/v1`, "anthropic-messages", false);
  await assert.rejects(requestText(request, credential, AbortSignal.timeout(5000)), { message: "fetch failed" });
  process.env.MODEL_ALLOW_PRIVATE_BASE_URL = "false";
  await assert.rejects(requestText(request, credential, AbortSignal.timeout(5000)), { code: "PRIVATE_MODEL_CHANNEL_URL_FORBIDDEN" });
  assert.equal(calls.length, 1);
});
