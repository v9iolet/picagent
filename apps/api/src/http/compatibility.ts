import { randomUUID } from "node:crypto";
import { json } from "node:stream/consumers";
import { Readable } from "node:stream";
import type { FastifyInstance, HTTPMethods } from "fastify";
import { fail } from "@picagent/core/api-errors";
import type { AppResponse } from "@picagent/core/api-response";
import type { StudioDependencies } from "@picagent/core/app-dependencies";
import { authRequestMeta, trustProxyFromEnv, type ConnectionMeta, type RequestHeaders } from "@picagent/core/auth/request-meta";

export async function injectNativeRequest(
  app: FastifyInstance, method: string, url: string,
  options: ConnectionMeta & { headers?: RequestHeaders; body?: unknown },
  deps: StudioDependencies, readBody?: () => Promise<Buffer | null>,
): Promise<AppResponse> {
  const verb = method.toUpperCase() as HTTPMethods;
  const headers = { ...options.headers };
  let payload;
  if (verb !== "GET" && verb !== "HEAD") {
    if (readBody) {
      // Do not start consuming the caller's stream until onRequest has authorized it.
      payload = Readable.from((async function* () { yield await readBody() ?? Buffer.alloc(0); })());
      if (!headers["content-length"]) headers["transfer-encoding"] = "chunked";
    } else if (options.body instanceof FormData) {
      const encoded = new Response(options.body);
      headers["content-type"] = encoded.headers.get("content-type")!;
      payload = Buffer.from(await encoded.arrayBuffer());
    } else if (Buffer.isBuffer(options.body)) {
      payload = options.body;
    } else if (options.body && typeof options.body === "object" && "bytes" in options.body &&
        Buffer.isBuffer(options.body.bytes) && /\/(input-images|restore-inputs)$/.test(url)) {
      const { bytes, mimeType, filename } = options.body as { bytes: Buffer; mimeType?: string; filename?: string };
      const form = new FormData();
      form.set("file", new Blob([Uint8Array.from(bytes)], { type: mimeType }), filename ?? "upload");
      const encoded = new Response(form);
      headers["content-type"] = encoded.headers.get("content-type")!;
      payload = Buffer.from(await encoded.arrayBuffer());
    } else if (options.body !== undefined) payload = JSON.stringify(options.body);
    // Only synthetic JSON calls and the legacy auth fixtures imply a content type.
    if (payload && (!readBody || /^\/api\/(auth|admin)\//.test(url))) headers["content-type"] ??= "application/json";
  }
  if (verb === "GET" && url.endsWith("/ocr") && options.body && typeof options.body === "object" && "sourceVersionId" in options.body) {
    url += "?sourceVersionId=" + encodeURIComponent(String(options.body.sourceVersionId));
  }
  const media = verb === "GET" && /^\/api\/viral-video\/.+\/(video|cover)(?:\?|$)/.test(url);
  const result = await app.inject({
    method: verb, url, headers, payload,
    remoteAddress: options.remoteAddress, payloadAsStream: media,
  });
  // Preserve the pre-parsed FormData helper's domain error for offline callers.
  if (result.statusCode === 413 && options.body instanceof FormData && url === "/api/viral-video/hooks/upload") {
    const video = options.body.get("video");
    if (video instanceof File && video.size > 50 * 1024 ** 2) return fail("HOOK_VIDEO_TOO_LARGE", 400, "视频不能超过 50 MiB");
  }
  const responseHeaders: Record<string, string> = {};
  const cache = result.headers["cache-control"];
  if (cache) responseHeaders["cache-control"] = String(cache);
  if (!String(result.headers["content-type"]).startsWith("application/json")) {
    for (const [key, value] of Object.entries(result.headers)) responseHeaders[key] = String(value);
    const contentType = typeof result.headers["content-type"] === "string" ? result.headers["content-type"] : undefined;
    const data = url.startsWith("/api/library/") && contentType ? { contentType } : null;
    const binary = media && result.headers["content-length"] !== "0" ? { stream: result.stream() }
      : { raw: media ? Buffer.alloc(0) : result.rawPayload };
    return { status: result.statusCode, headers: responseHeaders, body: { data, requestId: data ? randomUUID() : "" }, ...binary };
  }
  // The old in-process API promises a specific attribute order and accepts simulated TLS.
  if (deps.authService && result.headers["set-cookie"]) {
    const token = deps.authService.parseSessionCookie(String(result.headers["set-cookie"]));
    const { isSecureRequest } = authRequestMeta(headers, options, deps.trustProxy ?? trustProxyFromEnv());
    responseHeaders["set-cookie"] = token ? deps.authService.buildSessionCookie(token, isSecureRequest)
      : deps.authService.buildClearCookie(isSecureRequest);
  }
  return { status: result.statusCode, headers: responseHeaders, body: media ? await json(result.stream()) as AppResponse["body"] : result.json() };
}
