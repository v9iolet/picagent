import { modelChannelNetwork } from "./model-channel-network.js";
import { lookup } from "node:dns/promises";
import { randomUUID } from "node:crypto";
import type { Dispatcher } from "undici";
import { isGrokVideo } from "@picagent/shared/model-settings";
import { providerBaseUrl } from "../model-settings.js";
import { logObservation } from "../observability.js";
import { failModelArchive, finishModelArchive, startModelArchive } from "../prompt-archive.js";
import type { VideoChannel, VideoDownloadRequest, VideoDownloadResult, VideoProvider, VideoQueryRequest, VideoQueryResult, VideoSubmitRequest, VideoSubmitResult } from "../types.js";
import { canConnect } from "./public-url-network.js";
import { parseProviderJson } from "./provider-json.js";
import { downloadProviderVideo } from "./video-download.js";
import { buildVideoSubmitBody, VideoProviderError } from "./video-protocol.js";

const dimensionError = "参考素材尺寸或宽高比超出模型支持范围";
const messages = new Map(Object.entries({
  input_download_failed: "参考素材下载失败，请检查公网存储链接是否可访问且未过期",
  input_security_violation: "参考素材链接指向内网或不安全地址，已被上游拒绝",
  input_too_large: "参考素材文件体积超出上游限制",
  input_format_unsupported: "参考素材格式不受支持（图片请勿使用动图，视频请使用 H.264/H.265 MP4/MOV）",
  input_duration_out_of_range: "参考视频时长超出范围（单条需 2–15 秒，累计不超过上限）",
  input_dimensions_out_of_range: dimensionError,
  input_aspect_ratio_mismatch: dimensionError,
  content_policy_violation: "提示词或参考素材未通过内容安全审核，请调整文案或素材后重试",
  content_review_required: "内容触发人工复核未出片，请调整提示词后重试",
  fail_to_fetch_task: "上游视频生成服务繁忙，请稍后点击重试",
}));

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

const knownErrorPattern = new RegExp(`\\b(${[...messages.keys()].join("|")})\\b`, "i");
const internalErrorCodes = new Set([
  "INVALID_VIDEO_RESPONSE", "UNSAFE_VIDEO_URL", "VIDEO_REFERENCE_LIMIT_EXCEEDED",
  "INVALID_VIDEO_REFERENCE", "INVALID_VIDEO_OPTIONS", "INVALID_VIDEO_PROMPT", "PUBLIC_MEDIA_URL_REQUIRED",
  "VIDEO_PROMPT_TOO_LONG", "VIDEO_DOWNLOAD_FAILED", "VIDEO_DOWNLOAD_TOO_LARGE",
  "VIDEO_REDIRECT_LIMIT_EXCEEDED", "VIDEO_PROVIDER_TIMEOUT", "MODEL_PROTOCOL_NOT_AVAILABLE",
]);

function observableCode(code: string) {
  if (internalErrorCodes.has(code)) return code;
  const normalized = code.toLowerCase();
  return messages.has(normalized) ? normalized : "VIDEO_PROVIDER_FAILED";
}

function upstreamError(data: Record<string, unknown>) {
  const error = object(data.error);
  const reasons = [error.message, data.error, data.failure_reason, data.failed_reason, data.fail_reason, data.reason, data.message]
    .filter((value): value is string => typeof value === "string");
  const explicit = typeof error.code === "string" ? error.code.trim() : "";
  const known = messages.has(explicit.toLowerCase()) ? explicit : reasons.join(" ").match(knownErrorPattern)?.[1];
  const prefix = reasons[0]?.trim().match(/^\[?([a-z][a-z0-9_]*_[a-z0-9_]+)\]?(?:\s*:|$)/i)?.[1];
  const errorCode = known?.toLowerCase() || explicit || prefix || "VIDEO_PROVIDER_FAILED";
  return { errorCode, errorMessage: messages.get(errorCode.toLowerCase()) ?? "上游视频任务失败，请稍后重试" };
}

export function isSubmissionRejectionStatus(status: unknown): status is number {
  return typeof status === "number" && [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(status);
}

function containsTaskId(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, item]) => {
    if (["id", "task_id", "taskId", "providerTaskId"].includes(key)) {
      return typeof item === "string" ? !!item.trim() : item != null;
    }
    return containsTaskId(item);
  });
}

function invalidResponse() {
  return new VideoProviderError("INVALID_VIDEO_RESPONSE", "上游返回的视频任务数据无效");
}

function videosEndpoint(channel: VideoChannel) {
  if (channel.protocol !== "openai-videos") throw new VideoProviderError("MODEL_PROTOCOL_NOT_AVAILABLE", "该视频协议尚未接通");
  return providerBaseUrl(channel.baseUrl).replace(/\/+$/, "") + "/videos";
}
function taskEndpoint(request: VideoQueryRequest) {
  const id = request.providerTaskId;
  if (!id.trim() || id === "." || id === "..") throw invalidResponse();
  return videosEndpoint(request.channel) + "/" + encodeURIComponent(id);
}

function parseStatus(data: Record<string, unknown>): VideoQueryResult {
  const status = String(data.status).toLowerCase();
  const progress = typeof data.progress === "number" && Number.isFinite(data.progress) ? { progress: data.progress } : {};
  if (["unknown", "queued", "pending", "waiting", "created", "initializing", "in_progress", "processing", "running", "submitted"].includes(status)) return { status: "pending", ...progress };
  if (["failed", "cancelled", "canceled"].includes(status)) return { status: "failed", ...progress, ...upstreamError(data) };
  if (!["completed", "succeeded"].includes(status)) throw invalidResponse();
  const first = Array.isArray(data.data) ? object(data.data[0]) : {};
  const url = [object(data.metadata).url, data.url, first.url].find(v => typeof v === "string" && v.trim());
  return { status: "completed", ...progress, ...(typeof url === "string" && { downloadUrl: url }) };
}

type Result = VideoSubmitResult | VideoQueryResult | VideoDownloadResult;

// Only persist selected metadata. Prompts, upstream free text, media URLs and HTTP headers can all contain secrets.
function safeLabel(value: string, key: string) {
  return (key ? value.replaceAll(key, "[redacted]") : value)
    .replace(/Bearer\s+\S+|data:[^\s]+/gi, "[redacted]").replace(/[?#].*$/s, "");
}

async function observe<T extends Result>(flow: string, channel: VideoChannel, input: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const fields = { flow, model: safeLabel(channel.model, channel.apiKey), channelId: safeLabel(channel.source.channelId, channel.apiKey),
    channelName: safeLabel(channel.source.channelName, channel.apiKey), baseUrl: safeLabel(channel.baseUrl, channel.apiKey) };
  const archive = await startModelArchive({ type: "video-generation", flow, requestId: randomUUID(), provider: "vibeapi", model: fields.model,
    request: { ...fields, ...input } }).catch(() => {
    logObservation("video.archive_failed", fields);
    return null;
  });
  try {
    const result = await run();
    const status = "status" in result ? result.status : "rawStatus" in result ? safeLabel(result.rawStatus, channel.apiKey) : "completed";
    const failureCode = "errorCode" in result && result.errorCode ? result.errorCode : undefined;
    const output = { ...fields, status, durationMs: Date.now() - started,
      ...(failureCode ? { errorCode: observableCode(failureCode) } : {}) };
    const files = "bytes" in result ? [{ label: "video", mimeType: result.mimeType, bytes: result.bytes,
      filename: result.mimeType === "video/mp4" ? "video.mp4" : "video.mov" }] : [];
    // An archive write failure must not turn an accepted paid submission into a retry.
    await finishModelArchive(archive, output, files).catch(() => logObservation("video.archive_failed", fields));
    logObservation("video.provider", output);
    return result;
  } catch (cause) {
    const error = cause instanceof Error && cause.name === "TimeoutError"
      ? new VideoProviderError("VIDEO_PROVIDER_TIMEOUT", "视频服务请求超时，请稍后重试") : cause;
    const code = error instanceof VideoProviderError ? observableCode(error.code) : "VIDEO_PROVIDER_FAILED";
    const output = { ...fields, status: "failed", errorCode: code, durationMs: Date.now() - started };
    await failModelArchive(archive, new Error(code), output).catch(() => logObservation("video.archive_failed", fields));
    logObservation("video.provider", output);
    throw error;
  }
}

export class VibeApiVideoProvider implements VideoProvider {
  constructor(
    private readonly fetcher = fetch,
    private readonly downloadDispatcher?: Dispatcher,
    private readonly resolveReferenceHost = (host: string) => lookup(host, { all: true }),
    private readonly downloadTimeoutMs?: number,
    private readonly submitTimeoutMs = 120_000,
    private readonly queryTimeoutMs = 30_000,
  ) {}

  private async json(channel: VideoChannel, url: string, body?: ReturnType<typeof buildVideoSubmitBody>, signal?: AbortSignal) {
    const headers = new Headers({ Authorization: `Bearer ${channel.apiKey}` });
    if (body) headers.set("Content-Type", "application/json");
    const timeout = AbortSignal.timeout(body ? this.submitTimeoutMs : this.queryTimeoutMs);
    const response = await modelChannelNetwork.fetch(url, { method: body ? "POST" : "GET", headers, body: JSON.stringify(body),
      redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout }, this.fetcher);
    const text = await response.text();
    let parsed: unknown;
    try { parsed = parseProviderJson(text, channel.apiKey, "INVALID_VIDEO_RESPONSE"); }
    catch { if (response.ok) throw invalidResponse(); }
    const data = object(parsed);
    if (!response.ok) {
      const { errorCode, errorMessage } = upstreamError(data);
      const error = new VideoProviderError(errorCode, errorMessage, response.status);
      // A malformed or credential-bearing reply may hide a paid task. Never attach its body to errors.
      if (body && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (containsTaskId(parsed)) throw Object.assign(error, { hasTaskId: true });
        if (isSubmissionRejectionStatus(response.status)) throw Object.assign(error, { confirmedUnaccepted: true });
      }
      throw error;
    }
    return data;
  }

  submitTask(request: VideoSubmitRequest) {
    const input = { imageCount: request.images.length, videoCount: request.videos.length,
      imageByteLengths: request.images.map(image => image.startsWith("data:") ?
        Buffer.byteLength(image.slice(image.indexOf(",") + 1), "base64") : Buffer.byteLength(image)) };
    return observe("submit", request.channel, input, async () => {
      const endpoint = videosEndpoint(request.channel) + (isGrokVideo(request.channel.model) ? "/generations" : "");
      const body = buildVideoSubmitBody(request);
      // The gateway fetches these links from its own network. Reject private answers visible here as well.
      const hosts = new Set([...request.images, ...request.videos].filter(raw => !raw.startsWith("data:"))
        .map(raw => new URL(raw).hostname.replace(/^\[|\]$/g, "")));
      await Promise.all([...hosts].map(async host => {
        const addresses = await this.resolveReferenceHost(host);
        if (!canConnect(host, addresses)) {
          throw new VideoProviderError("UNSAFE_VIDEO_URL", "参考素材主机解析到不安全的地址");
        }
      }));
      const data = await this.json(request.channel, endpoint, body);
      if (typeof data.id !== "string" || !data.id.trim() || data.id === "." || data.id === "..") throw invalidResponse();
      return { providerTaskId: data.id, renderedPrompt: body.prompt, rawStatus: typeof data.status === "string" ? data.status : "submitted" };
    });
  }

  queryTask(request: VideoQueryRequest) {
    return observe("query", request.channel, {}, async () => parseStatus(await this.json(request.channel, taskEndpoint(request), undefined, request.signal)));
  }

  downloadVideo(request: VideoDownloadRequest) {
    return observe("download", request.channel, {}, () =>
      downloadProviderVideo(request, new URL(taskEndpoint(request) + "/content"), this.fetcher, this.downloadDispatcher, this.downloadTimeoutMs));
  }
}
