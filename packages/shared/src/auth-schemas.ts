import * as z from "zod";
import { pageQuerySchema, uuidSchema } from "./validation.js";

const required = (error: string) => z.string({ error }).trim().min(1, { error });
const captcha = {
  captchaId: required("CAPTCHA_REQUIRED"),
  captchaCode: required("CAPTCHA_REQUIRED"),
};
const credentials = required("AUTH_FIELDS_REQUIRED");
export const loginSchema = z.object({
  identifier: credentials.optional(),
  username: credentials.optional(),
  password: z.string({ error: "AUTH_FIELDS_REQUIRED" }).min(1, "AUTH_FIELDS_REQUIRED"),
  ...captcha,
}, { error: "AUTH_FIELDS_REQUIRED" }).refine(data => !!(data.identifier ?? data.username), {
  when: ({ value }) => !!value && typeof value === "object",
  path: ["identifier"], error: "AUTH_FIELDS_REQUIRED",
});

export const emailSchema = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
export const emailCodeSchema = z.string({ error: issue => issue.input == null ? "EMAIL_CODE_REQUIRED" : "INVALID_EMAIL_CODE" })
  .trim().min(1, "EMAIL_CODE_REQUIRED").regex(/^\d{6}$/, "INVALID_EMAIL_CODE");
export const passwordSchema = z.string().refine(value => {
  const length = [...value].length;
  return length >= 8 && length <= 128;
}).meta({ minLength: 8, maxLength: 128 });
export const accountNamesSchema = z.object({
  username: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{2,31}$/i),
  displayName: z.string().trim().refine(value => [...value].length <= 40).nullish(),
});
export const sendCodeSchema = z.object({
  ...captcha,
  purpose: z.enum(["register", "bind_email", "change_password", "reset_password"]),
  email: emailSchema.or(z.literal("").transform(() => undefined)).optional(),
}).refine(data => data.purpose === "change_password" || !!data.email, { path: ["email"] });
export const registerSchema = accountNamesSchema.extend({ email: emailSchema, password: passwordSchema, emailCode: emailCodeSchema });
export const resetPasswordSchema = z.object({ newPassword: passwordSchema, email: emailSchema, emailCode: emailCodeSchema });
export const changePasswordSchema = z.object({
  currentPassword: z.string({ error: "INVALID_CURRENT_PASSWORD" }).min(1, "INVALID_CURRENT_PASSWORD"),
  newPassword: passwordSchema,
  emailCode: emailCodeSchema.optional(),
});
export const bindEmailSchema = z.object({ email: emailSchema, emailCode: emailCodeSchema });

const role = z.enum(["admin", "user"]);
const status = z.enum(["active", "disabled"]);
export const adminUserParamsSchema = z.object({ userId: uuidSchema });
export const adminUserQuerySchema = z.object({
  query: z.string().trim().default(""),
  role: z.enum(["all", ...role.options]).default("all"),
  status: z.enum(["regular", "all", "deleted", ...status.options]).default("regular"),
  page: pageQuerySchema.shape.page.default(1),
  pageSize: pageQuerySchema.shape.pageSize.default(20),
}).refine(q => Number.isSafeInteger((q.page - 1) * q.pageSize), { path: ["page"] });
export const adminCreateUserSchema = accountNamesSchema.extend({
  email: z.union([emailSchema, z.string().trim().length(0)]).nullish(),
  password: passwordSchema,
  role: role.default("user"),
});
export const adminStatusSchema = z.object({ status });
export const adminResetPasswordSchema = z.union([
  z.object({ generateTemporary: z.literal(true) }),
  z.object({ generateTemporary: z.literal(false).optional(), newPassword: passwordSchema }),
]);
export const adminDeleteUserSchema = z.object({ confirmUsername: z.string({ error: "USERNAME_CONFIRMATION_MISMATCH" }).min(1, "USERNAME_CONFIRMATION_MISMATCH") });

export const authUserSchema = z.object({
  id: z.string(), username: z.string(), displayName: z.string().nullable(),
  email: z.string().nullable(), emailVerified: z.boolean(), role,
});
export const adminUserSummarySchema = authUserSchema.extend({
  status, deletedAt: z.string().nullable(), createdAt: z.string(), lastLoginAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(), activeSessionCount: z.number(),
  stats: z.object({ productCardCount: z.number(), suiteBatchCount: z.number() }),
});
export const adminUserListSchema = z.object({
  items: z.array(adminUserSummarySchema), total: z.number(), page: z.number(), pageSize: z.number(),
  summary: z.object({ totalActive: z.number(), totalDisabled: z.number(), totalAdmins: z.number() }),
});
