import { isGoogleAiStudioHost, type TextProtocol } from "@picagent/shared/model-settings";
import { modelChannelNetwork, PrivateModelUrlError } from "./model-channel-network.js";
import { parseProviderJson } from "./provider-json.js";

export type VisionContent = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export interface TextInput {
  baseUrl: string;
  protocol: TextProtocol;
  model: string;
  system: string;
  user: string | VisionContent[];
  format: "json" | "text";
  temperature: number;
  stream: boolean;
}

function inlineImage(url: string) {
  const prefix = /^data:([^;,]+);base64,/.exec(url);
  if (!prefix) throw new Error("LLM_INVALID_IMAGE");
  return { mimeType: prefix[1], data: url.slice(prefix[0].length) };
}

export function buildTextRequest(input: TextInput, archiveLabels?: string[]) {
  const { protocol, system, user, model, temperature, stream } = input;
  const json = input.format === "json";
  const parts: VisionContent[] = typeof user === "string" ? [{ type: "text", text: user }] : user;
  const base = new URL(input.baseUrl);
  const endpoint = new URL(base.origin);
  const prefix = base.pathname.replace(/\/+$/, "");
  let imageIndex = 0;
  function imageData(data: string) {
    if (!archiveLabels) return data;
    const label = archiveLabels[imageIndex];
    imageIndex += 1;
    return `[archive-input-${imageIndex}:${label}]`;
  }
  const options = { model, ...(stream && { stream }) };
  switch (protocol) {
    case "openai-chat": {
      endpoint.pathname = `${prefix}/chat/completions`;
      const content = typeof user === "string" ? user : user.map(part => part.type === "text" ? part :
        { type: "image_url", image_url: { url: imageData(part.image_url.url) } });
      return { endpoint, body: {
        ...options, temperature, ...(stream && { stream_options: { include_usage: true } }),
        ...(json && { response_format: { type: "json_object" } }),
        messages: [{ role: "system", content: system }, { role: "user", content }],
      } };
    }
    case "openai-responses": {
      endpoint.pathname = `${prefix || "/v1"}/responses`;
      const content = parts.map(part => part.type === "text" ? { type: "input_text", text: part.text } :
        { type: "input_image", image_url: imageData(part.image_url.url) });
      if (json && !parts.some(part => part.type === "text" && /json/i.test(part.text))) {
        content.push({ type: "input_text", text: "请仅返回合法 JSON 对象。" });
      }
      return { endpoint, body: {
        ...options, instructions: system, input: [{ role: "user", content }],
        ...(json && { text: { format: { type: "json_object" } } }),
      } };
    }
    case "anthropic-messages": {
      endpoint.pathname = `${prefix || "/v1"}/messages`;
      const content = parts.map(part => {
        if (part.type === "text") return part;
        const { mimeType, data } = inlineImage(part.image_url.url);
        return { type: "image", source: { type: "base64", media_type: mimeType, data: imageData(data) } };
      });
      return { endpoint, body: {
        ...options, max_tokens: 8192, system: json ? `${system}\n只返回一个合法 JSON 对象，不要使用 Markdown 或附加说明。` : system,
        messages: [{ role: "user", content }],
      } };
    }
    case "gemini-generate-content": {
      const path = prefix.replace(/\/(?:v1beta\/openai|v1beta|v1)$/, "");
      const modelId = encodeURIComponent(model.replace(/^models\//i, ""));
      endpoint.pathname = `${path}/v1beta/models/${modelId}:${stream ? "streamGenerateContent" : "generateContent"}`;
      if (stream) endpoint.searchParams.set("alt", "sse");
      const content = parts.map(part => {
        if (part.type === "text") return { text: part.text };
        const { mimeType, data } = inlineImage(part.image_url.url);
        return { inlineData: { mimeType, data: imageData(data) } };
      });
      return { endpoint, body: {
        systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: content }],
        generationConfig: { temperature, ...(json && { responseMimeType: "application/json" }) },
      } };
    }
  }
}

function textHeaders(protocol: TextProtocol, endpoint: URL, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (protocol === "gemini-generate-content") {
    headers["x-goog-api-key"] = apiKey;
    if (isGoogleAiStudioHost(endpoint.hostname)) return headers;
  }
  headers.authorization = `Bearer ${apiKey}`;
  if (protocol === "anthropic-messages") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  }
  return headers;
}

async function* serverEvents(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop()!;
    for (const frame of frames) yield parseFrame(frame);
  }
  buffer += decoder.decode();
  if (buffer) yield parseFrame(buffer);
}

function parseFrame(frame: string) {
  const lines = frame.split(/\r?\n/);
  const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim();
  const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
  return { event, data };
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === "object" ? value as Fields : {};
}

function list(value: unknown): Fields[] {
  return Array.isArray(value) ? value.map(fields) : [];
}

interface TextResult {
  content?: string;
  usage: { input?: number; output?: number };
  done: boolean;
}

function collect(protocol: TextProtocol, result: TextResult, payload: Fields, streamed: boolean, event?: string) {
  const type = payload.type ?? event;
  if (payload.error || type === "error" || type === "response.failed" || type === "response.incomplete") {
    throw new Error("UPSTREAM_ERROR");
  }
  function append(value: unknown) {
    if (typeof value === "string") result.content = (result.content ?? "") + value;
  }
  function usage(input: unknown, output: unknown) {
    if (typeof input === "number") result.usage.input = input;
    if (typeof output === "number") result.usage.output = output;
  }
  switch (protocol) {
    case "openai-chat": {
      const choice = list(payload.choices)[0];
      append(fields(streamed ? choice?.delta : choice?.message).content);
      if (choice?.finish_reason) result.done = true;
      const tokens = fields(payload.usage);
      usage(tokens.prompt_tokens, tokens.completion_tokens);
      break;
    }
    case "openai-responses": {
      if (type === "response.output_text.delta") append(payload.delta);
      if (streamed && type !== "response.completed") break;
      const response = streamed ? fields(payload.response) : payload;
      if (response.error || response.status === "failed" || response.status === "incomplete") throw new Error("UPSTREAM_ERROR");
      if (result.content === undefined) {
        for (const item of list(response.output)) {
          for (const part of list(item.content)) if (part.type === "output_text") append(part.text);
        }
        if (result.content === undefined) append(response.output_text);
      }
      const tokens = fields(response.usage);
      usage(tokens.input_tokens, tokens.output_tokens);
      result.done = true;
      break;
    }
    case "anthropic-messages": {
      if (!streamed) {
        for (const part of list(payload.content)) if (part.type === "text") append(part.text);
      } else if (type === "content_block_start") {
        const block = fields(payload.content_block);
        if (block.type === "text") append(block.text);
      } else if (type === "content_block_delta") {
        const delta = fields(payload.delta);
        if (delta.type === "text_delta") append(delta.text);
      } else if (type === "message_stop") result.done = true;
      const tokens = fields(type === "message_start" ? fields(payload.message).usage : payload.usage);
      usage(tokens.input_tokens, tokens.output_tokens);
      break;
    }
    case "gemini-generate-content": {
      const candidate = list(payload.candidates)[0];
      for (const part of list(fields(candidate?.content).parts)) if (!part.thought) append(part.text);
      if (candidate?.finishReason) result.done = true;
      const tokens = fields(payload.usageMetadata);
      const thoughts = typeof tokens.thoughtsTokenCount === "number" ? tokens.thoughtsTokenCount : 0;
      usage(tokens.promptTokenCount, typeof tokens.candidatesTokenCount === "number" ? tokens.candidatesTokenCount + thoughts : undefined);
      break;
    }
  }
}

export class TextResponseError extends Error {
  constructor(message: string, readonly responseStatus: number) { super(message); }
}

export async function requestText(input: TextInput, apiKey: string, signal: AbortSignal, scope: "LLM" | "OCR" = "LLM") {
  const { endpoint, body } = buildTextRequest(input);
  let response: Response;
  try {
    response = await modelChannelNetwork.fetch(endpoint, {
      method: "POST", redirect: "error", signal, headers: textHeaders(input.protocol, endpoint, apiKey), body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof PrivateModelUrlError) throw error;
    if (signal.aborted || (error instanceof Error && error.name === "AbortError")) throw new Error(`${scope}_TIMEOUT`);
    const causeCode = (error as { cause?: { code?: unknown }; code?: unknown })?.cause?.code ?? (error as { code?: unknown })?.code;
    const err = new TypeError("fetch failed");
    if (typeof causeCode === "string" && /^[A-Z][A-Z0-9_]{1,40}$/.test(causeCode)) Object.assign(err, { code: causeCode });
    throw err;
  }
  const httpStatus = response.status;
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new TextResponseError(`${scope}_HTTP_${httpStatus}`, httpStatus);
  }
  const invalid = `${scope}_INVALID_HTTP_RESPONSE`;
  const result: TextResult = { usage: {}, done: false };
  try {
    if (response.headers.get("content-type")?.toLowerCase().includes("text/event-stream") && response.body) {
      for await (const { event, data } of serverEvents(response.body)) {
        if (event === "error") throw new Error(invalid);
        if (!data) continue;
        if (data.trim() === "[DONE]") {
          if (input.protocol === "openai-chat") result.done = true;
          break;
        }
        collect(input.protocol, result, fields(parseProviderJson(data, apiKey, invalid)), true, event);
        if (result.done && (input.protocol === "anthropic-messages" || input.protocol === "openai-responses")) break;
      }
      if (!result.done) throw new Error(invalid);
    } else {
      collect(input.protocol, result, fields(parseProviderJson(await response.text(), apiKey, invalid)), false);
    }
    if (apiKey && result.content?.includes(apiKey)) throw new Error(invalid);
  } catch {
    if (signal.aborted) throw new Error(`${scope}_TIMEOUT`);
    throw new TextResponseError(invalid, httpStatus);
  }
  const { content, usage } = result;
  if (content === undefined || (input.format === "json" && !content)) throw new TextResponseError(`${scope}_EMPTY_RESPONSE`, httpStatus);
  let parsed: unknown = content;
  if (input.format === "json") {
    const invalidJson = `${scope}_INVALID_JSON_RESPONSE`;
    try { parsed = parseProviderJson(content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""), apiKey, invalidJson); }
    catch { throw new TextResponseError(invalidJson, httpStatus); }
  }
  return { httpStatus, content, parsed, usage };
}
