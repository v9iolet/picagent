import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { FastifyInstance, HTTPMethods } from "fastify";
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
    } else if (options.body !== undefined) payload = JSON.stringify(options.body);
    // Only synthetic JSON calls and the legacy auth fixtures imply a content type.
    if (payload && (!readBody || /^\/api\/(auth|admin)\//.test(url))) headers["content-type"] ??= "application/json";
  }
  const result = await app.inject({ method: verb, url, headers, payload, remoteAddress: options.remoteAddress });
  const responseHeaders: Record<string, string> = {};
  const cache = result.headers["cache-control"];
  if (cache) responseHeaders["cache-control"] = String(cache);
  // The old in-process API promises a specific attribute order and accepts simulated TLS.
  if (deps.authService && result.headers["set-cookie"]) {
    const token = deps.authService.parseSessionCookie(String(result.headers["set-cookie"]));
    const { isSecureRequest } = authRequestMeta(headers, options, deps.trustProxy ?? trustProxyFromEnv());
    responseHeaders["set-cookie"] = token ? deps.authService.buildSessionCookie(token, isSecureRequest)
      : deps.authService.buildClearCookie(isSecureRequest);
  }
  const contentType = result.headers["content-type"];
  if (typeof contentType === "string" && !contentType.startsWith("application/json")) {
    responseHeaders["content-type"] = contentType;
    const data = url.startsWith("/api/library/") ? { contentType } : null;
    return { status: result.statusCode, headers: responseHeaders, body: { data, requestId: randomUUID() }, raw: result.rawPayload };
  }
  return { status: result.statusCode, headers: responseHeaders, body: result.json() };
}
