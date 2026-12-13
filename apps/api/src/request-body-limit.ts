import { VIRAL_ORIGINAL_MAX_BYTES } from "@picagent/core/viral-video/limits";
import { randomUUID } from "node:crypto";
import type http from "node:http";
import { errorMessages } from "@picagent/core/api-errors";

// 普通 JSON 接口默认上限 1 MiB（覆盖提示词模板编辑、画布布局保存等常规文本请求）。
export const DEFAULT_REQUEST_BODY_MAX_BYTES = 1 * 1024 * 1024;
// 图片编辑器单次操作草稿包含高刷蒙版矢量笔触坐标数组，长时间涂抹可能超过 1 MiB，单独放宽至 4 MiB。
export const IMAGE_EDITOR_OPERATION_BODY_MAX_BYTES = 4 * 1024 * 1024;
// 单张图片最大 12 MiB，multipart/form-data 封装预留余量至 16 MiB。
export const SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES = 16 * 1024 * 1024;
// 单张图片最大 12 MiB，Base64 编码后约 16 MiB；复刻接口单次最多携带 6 张参考图 + 6 张产品图 = 12 张（192 MiB），预留 8 MiB JSON 元数据与字段余量，总上限 200 MiB。
export const REPLICA_REQUEST_BODY_MAX_BYTES = (12 * 16 + 8) * 1024 * 1024;
// 商品信息卡写接口单次最多携带 6 张供应商参考图（单张 12 MiB，Base64 约 16 MiB，共 96 MiB），预留 4 MiB JSON 字段余量，总上限 100 MiB。
export const PRODUCT_CARD_WRITE_BODY_MAX_BYTES = (6 * 16 + 4) * 1024 * 1024;

export { VIRAL_ORIGINAL_MAX_BYTES };
export const VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES = 4 * Math.ceil(VIRAL_ORIGINAL_MAX_BYTES / 3) + DEFAULT_REQUEST_BODY_MAX_BYTES;
// Five inline originals plus base64 padding and the JSON envelope.
export const VIRAL_AI_WRITE_BODY_MAX_BYTES = 5 * 4 * Math.ceil(VIRAL_ORIGINAL_MAX_BYTES / 3) + DEFAULT_REQUEST_BODY_MAX_BYTES;
// 视频 50 MiB、封面 10 MiB，另预留 multipart 封装空间。
export const VIRAL_HOOK_UPLOAD_BODY_MAX_BYTES = 61 * 1024 ** 2;

export const VIRAL_BATCH_BODY_MAX_BYTES = VIRAL_AI_WRITE_BODY_MAX_BYTES;

// The legacy reader and Fastify registration share one route matrix.
export const bridgedLargeBodyRoutes = [
  ["POST", "/api/viral-video", VIRAL_BATCH_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/creators/upload", VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/creators/system", VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/ai-write", VIRAL_AI_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/hooks/upload", VIRAL_HOOK_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/replicas", REPLICA_REQUEST_BODY_MAX_BYTES],
  ["POST", "/api/suites/:suiteId/input-images", SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/listing-copies/:jobId/input-images", SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/image-editor/sessions/:sessionId/versions/:versionId/restore-inputs", SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/image-editor/sessions/:sessionId/operations", IMAGE_EDITOR_OPERATION_BODY_MAX_BYTES],
] as const;

export const largeBodyRoutes = [
  ...bridgedLargeBodyRoutes,
  ["POST", "/api/product-cards", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["PATCH", "/api/product-cards/:id", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/product-onboarding/sessions", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/product-onboarding/sessions/:id/messages", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["PATCH", "/api/product-onboarding/sessions/:id/draft", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
] as const;

const patterns = largeBodyRoutes.map(([method, url, limit]) => ({
  method, pattern: new RegExp("^" + url.replace(/:\w+/g, "[^/]+") + "$"), limit,
}));

export function resolveRequestBodyLimit(method: string | undefined, pathname: string): number {
  const verb = method?.toUpperCase();
  return patterns.find(entry => entry.method === verb && entry.pattern.test(pathname))?.limit ?? DEFAULT_REQUEST_BODY_MAX_BYTES;
}

export async function readRequestBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const declaredLength = Number(req.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    req.resume();
    return null;
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      chunks.length = 0;
      req.resume();
      return null;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export function writePayloadTooLarge(res: http.ServerResponse, req?: http.IncomingMessage): void {
  const payload = Buffer.from(
    JSON.stringify({
      error: { code: "PAYLOAD_TOO_LARGE", message: errorMessages.PAYLOAD_TOO_LARGE },
      requestId: randomUUID(),
    }),
    "utf8",
  );
  res.writeHead(413, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(payload.length),
    connection: "close",
  });
  res.write(payload, () => {
    if (!req || req.complete || req.destroyed) {
      if (!res.writableEnded) res.end();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!res.writableEnded) res.end();
      if (!req.destroyed) req.destroy();
    };
    const timer = setTimeout(finish, 200);
    timer.unref();
    req.once("end", finish);
    req.once("close", finish);
    req.once("error", finish);
    req.resume();
  });
}

export async function readBoundedRequestBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
): Promise<Buffer | null> {
  const maxBytes = resolveRequestBodyLimit(req.method, pathname);
  const body = await readRequestBody(req, maxBytes);
  if (body === null) {
    writePayloadTooLarge(res, req);
    return null;
  }
  return body;
}
