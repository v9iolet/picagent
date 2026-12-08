import { modelChannelNetwork, PrivateModelUrlError } from "./model-channel-network.js";
import type { Dispatcher } from "undici";
import type { VideoDownloadRequest, VideoDownloadResult } from "../types.js";
import { createPublicUrlDispatcher } from "./public-url-network.js";
import { publicVideoUrl, VideoProviderError } from "./video-protocol.js";

const publicDispatcher = createPublicUrlDispatcher();
const defaultDownloadTimeoutMs = 180_000;
const maxBytes = 120 * 1024 * 1024;
const tooLarge = () => new VideoProviderError("VIDEO_DOWNLOAD_TOO_LARGE", "成片超过 120 MiB 下载上限");
const invalid = () => new VideoProviderError("INVALID_VIDEO_RESPONSE", "上游未返回有效的 MP4 或 MOV 视频");

async function readVideo(response: Response): Promise<VideoDownloadResult> {
  if (!response.ok || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw response.ok ? tooLarge() : new VideoProviderError("VIDEO_DOWNLOAD_FAILED", "成片下载失败", response.status);
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks, length);
  if (length <= 32 || bytes.toString("latin1", 4, 8) !== "ftyp") throw invalid();
  return { bytes, mimeType: bytes.toString("latin1", 8, 12) === "qt  " ? "video/quicktime" : "video/mp4" };
}

export async function downloadProviderVideo(request: VideoDownloadRequest, content: URL, fetcher: typeof fetch, dispatcher?: Dispatcher, timeoutMs = defaultDownloadTimeoutMs) {
  const initial = URL.parse(request.downloadUrl ?? content.href, content);
  if (!initial) throw new VideoProviderError("UNSAFE_VIDEO_URL", "视频地址无效");
  // The gateway's authenticated content endpoint uses the same policy as submit and poll.
  // Signed media URLs returned by the gateway use the separate media download policy.
  const isContent = (url: URL) => url.origin === content.origin && url.pathname === content.pathname && !url.username && !url.password;
  let url = isContent(initial) ? initial : publicVideoUrl(initial.href);
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;
  for (let hop = 0; hop <= 5; hop++) {
    const headers = new Headers();
    if (url.origin === content.origin && url.pathname === content.pathname) {
      headers.set("authorization", `Bearer ${request.channel.apiKey}`);
    }
    const requestInit = { headers, signal, redirect: "manual" as const, ...(dispatcher && { dispatcher }) };
    const response = await (isContent(url)
      ? modelChannelNetwork.fetch(url, requestInit, fetcher)
      : fetcher(url, { ...requestInit, dispatcher: dispatcher ?? publicDispatcher } as RequestInit)).catch((error: unknown) => {
      if (error instanceof PrivateModelUrlError || (error instanceof Error && error.cause instanceof Error && error.cause.message === "INVALID_PROVIDER_RESPONSE")) {
        throw new VideoProviderError("UNSAFE_VIDEO_URL", "视频主机解析到不安全的地址");
      }
      throw error;
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return readVideo(response);
    await response.body?.cancel().catch(() => undefined);
    const location = response.headers.get("location");
    if (!location) throw invalid();
    url = publicVideoUrl(location, url);
  }
  throw new VideoProviderError("VIDEO_REDIRECT_LIMIT_EXCEEDED", "成片下载重定向次数过多");
}
