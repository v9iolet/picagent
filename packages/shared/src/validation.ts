import * as z from "zod";
import { authErrorMessages } from "./auth-errors.js";

export const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const uuidSchema = z.string().trim().regex(UUID_RE).toLowerCase();
export const nonEmptyStringSchema = z.string().trim().min(1);

function integer(min: number, max = Number.MAX_SAFE_INTEGER) {
  const numeric = z.number().int().min(min).max(max);
  return z.union([z.string().trim().regex(/^\d+$/).transform(Number).pipe(numeric), numeric]);
}

export const pageQuerySchema = z.object({
  page: integer(1).optional(),
  pageSize: integer(1, 100).optional(),
});

export const paginationQuerySchema = pageQuerySchema.extend({
  limit: integer(1, 100).optional(),
  offset: integer(0).optional(),
}).transform(({ page = 1, pageSize = 24, limit, offset }, ctx) => {
  if (limit !== undefined || offset !== undefined) return { limit: limit ?? 24, offset: offset ?? 0 };
  const start = (page - 1) * pageSize;
  if (!Number.isSafeInteger(start)) ctx.addIssue({ code: "custom", path: ["page"], message: "INVALID_PAGINATION" });
  return { limit: pageSize, offset: start };
});

const messages = {
  ...authErrorMessages,
  INVALID_REQUEST_BODY: "请求体格式不正确",
  INVALID_PAGINATION: "分页参数无效",
  INVALID_SUITE_ID: "方案不存在",
  PRODUCT_CARD_REQUIRED_FIELDS_MISSING: "请补齐必填商品信息",
  PRODUCT_CARD_VALIDATION_FAILED: "商品信息卡字段不符合格式或长度要求",
};
type ValidationCode = keyof typeof messages;
type Issue = Pick<z.core.$ZodIssue, "path" | "message">;

const hints: Record<string, string> = {
  username: "用户名须为 3 到 32 位，以字母或数字开头，仅支持字母、数字、下划线和短横线",
  displayName: "显示名称不能超过 40 个字符",
  email: "请输入有效的邮箱地址",
  password: "密码长度须为 8 到 128 个字符",
  newPassword: "新密码长度须为 8 到 128 个字符",
  role: "请选择有效的角色",
  status: "请选择有效的账号状态",
  purpose: "请选择有效的验证码用途",
  page: "请输入有效的页码",
  pageSize: "每页数量须为 1 到 100",
  limit: "每页数量须为 1 到 100",
  offset: "偏移量须为非负整数",
};

// Only catalogued messages may cross the HTTP boundary, never raw validator output.
export function validationError(source: z.ZodError | readonly Issue[], fallback: ValidationCode = "INVALID_REQUEST_BODY") {
  const issues = "issues" in source ? source.issues : source;
  const fields = new Map<string, string>();
  let code = fallback;
  for (const [index, issue] of issues.entries()) {
    const field = issue.path.join(".") || "_root";
    const key = Object.hasOwn(messages, issue.message) ? issue.message as ValidationCode : fallback;
    if (index === 0 || key === "AUTH_FIELDS_REQUIRED") code = key;
    if (fields.has(field)) continue;
    const hint = Object.hasOwn(hints, field) && key === fallback ? hints[field] : messages[key];
    fields.set(field, hint);
  }
  return { code, message: messages[code], details: { fieldErrors: Object.fromEntries(fields) } };
}
