import type { AppResponse } from "@picagent/core/api-response";
import type { SuiteStudioApp } from "../app.js";
import type { ConnectionMeta } from "@picagent/core/auth/request-meta";

export async function dispatchJsonRequest(
  request: SuiteStudioApp["request"],
  method: string,
  url: URL,
  headers: Record<string, string | undefined>,
  bytes: Buffer,
  meta?: ConnectionMeta,
): Promise<AppResponse> {
  let body: unknown;
  if (bytes.length) {
    try { body = JSON.parse(bytes.toString("utf8")); } catch { body = undefined; }
  }
  return request(method, url.pathname + url.search, { headers, body, ...meta });
}
