import { SUITE_AI_WRITE_IMAGE_BYTES } from "@picagent/shared/creation-schemas";
import { VIRAL_ORIGINAL_MAX_BYTES } from "@picagent/core/viral-video/limits";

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

export const SUITE_AI_WRITE_BODY_MAX_BYTES = 6 * 4 * Math.ceil(SUITE_AI_WRITE_IMAGE_BYTES / 3) + DEFAULT_REQUEST_BODY_MAX_BYTES;

export const largeBodyRoutes = [
  ["POST", "/api/suites/ai-write", SUITE_AI_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/viral-video", VIRAL_BATCH_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/creators/upload", VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/creators/system", VIRAL_CREATOR_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/ai-write", VIRAL_AI_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/viral-video/hooks/upload", VIRAL_HOOK_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/replicas", REPLICA_REQUEST_BODY_MAX_BYTES],
  ["POST", "/api/product-cards", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["PATCH", "/api/product-cards/:id", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/product-onboarding/sessions", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/product-onboarding/sessions/:id/messages", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["PATCH", "/api/product-onboarding/sessions/:id/draft", PRODUCT_CARD_WRITE_BODY_MAX_BYTES],
  ["POST", "/api/suites/:suiteId/input-images", SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/listing-copies/:jobId/input-images", SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/image-editor/sessions/:sessionId/versions/:versionId/restore-inputs", SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES],
  ["POST", "/api/image-editor/sessions/:sessionId/operations", IMAGE_EDITOR_OPERATION_BODY_MAX_BYTES],
] as const;

const patterns = largeBodyRoutes.map(([method, url, limit]) => ({
  method, pattern: new RegExp("^" + url.replace(/:\w+/g, "[^/]+") + "$"), limit,
}));

export function resolveRequestBodyLimit(method: string | undefined, pathname: string): number {
  const verb = method?.toUpperCase();
  return patterns.find(entry => entry.method === verb && entry.pattern.test(pathname))?.limit ?? DEFAULT_REQUEST_BODY_MAX_BYTES;
}
