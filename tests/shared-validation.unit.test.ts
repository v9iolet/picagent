import assert from "node:assert/strict";
import test from "node:test";
import { nonEmptyStringSchema, paginationQuerySchema, uuidSchema, validationError } from "@picagent/shared/validation";
import {
  adminCreateUserSchema, adminDeleteUserSchema, adminResetPasswordSchema, adminStatusSchema, adminUserQuerySchema,
  bindEmailSchema, changePasswordSchema, emailCodeSchema, loginSchema, registerSchema, resetPasswordSchema, sendCodeSchema,
} from "@picagent/shared/auth-schemas";

test("共享标识符、非空文字和两种分页参数沿用 API 约束", () => {
  const uuid = "ABCDEF12-3456-7890-ABCD-123456789012";
  assert.equal(uuidSchema.parse(" " + uuid + " "), uuid.toLowerCase());
  assert.equal(uuidSchema.safeParse("not-an-id").success, false);
  assert.equal(nonEmptyStringSchema.parse(" 方案 "), "方案");
  assert.equal(nonEmptyStringSchema.safeParse(" \t").success, false);
  assert.deepEqual(paginationQuerySchema.parse({}), { limit: 24, offset: 0 });
  assert.deepEqual(paginationQuerySchema.parse({ page: "3", pageSize: 100 }), { limit: 100, offset: 200 });
  assert.deepEqual(paginationQuerySchema.parse({ limit: "1", offset: "5" }), { limit: 1, offset: 5 });
  for (const query of [{ limit: 101 }, { pageSize: 0 }, { page: 0 }, { offset: -1 }, { page: "1e2" },
    { offset: null }, { limit: 1.1 }]) {
    assert.equal(paginationQuerySchema.safeParse(query).success, false);
  }
  const overflow = paginationQuerySchema.safeParse({ page: Number.MAX_SAFE_INTEGER, pageSize: 100 });
  assert.ok(!overflow.success);
  const error = validationError(overflow.error);
  assert.equal(error.code, "INVALID_PAGINATION");
  assert.equal(error.message, "分页参数无效");
});

test("认证契约规范化邮箱和验证码，保留密码空格与 Unicode 字符计数", () => {
  const otp = { email: " User@Example.org ", emailCode: " 001234 " };
  const captcha = { captchaId: " captcha ", captchaCode: " test " };
  const password = " 123456 ";
  const account = registerSchema.parse({ ...otp, username: " Reader ", password, displayName: "😀".repeat(40) });
  assert.equal(account.username, "Reader");
  assert.equal(account.email, "user@example.org");
  assert.equal(account.password, password);
  assert.equal(account.emailCode, "001234");
  assert.equal(loginSchema.parse({ ...captcha, identifier: " reader ", password }).identifier, "reader");
  assert.equal(sendCodeSchema.safeParse({ ...captcha, purpose: "change_password" }).success, true);
  assert.equal(sendCodeSchema.parse({ ...captcha, purpose: "change_password", email: "" }).email, undefined);
  for (const purpose of ["register", "reset_password", "bind_email"]) {
    for (const email of ["", "invalid"]) assert.equal(sendCodeSchema.safeParse({ ...captcha, purpose, email }).success, false);
  }
  assert.equal(sendCodeSchema.safeParse({ ...captcha, purpose: "register" }).success, false);
  assert.equal(resetPasswordSchema.parse({ ...otp, newPassword: password }).emailCode, "001234");
  assert.equal(changePasswordSchema.safeParse({ currentPassword: "old", newPassword: password }).success, true);
  assert.equal(bindEmailSchema.parse(otp).email, "user@example.org");
  for (const value of [123456, "１２３４５６", "12345", "1234567", ""]) assert.equal(emailCodeSchema.safeParse(value).success, false);
});

test("管理员筛选、临时密码和软删除确认保留业务含义", () => {
  assert.deepEqual(adminUserQuerySchema.parse({}), { page: 1, pageSize: 20, status: "regular", role: "all", query: "" });
  assert.equal(adminUserQuerySchema.safeParse({ status: "invalid" }).success, false);
  assert.equal(adminCreateUserSchema.parse({ username: "member", password: "12345678" }).role, "user");
  assert.equal(adminStatusSchema.safeParse({ status: "deleted" }).success, false);
  assert.equal(adminResetPasswordSchema.safeParse({ generateTemporary: true }).success, true);
  assert.equal(adminResetPasswordSchema.safeParse({ generateTemporary: false }).success, false);
  assert.equal(adminDeleteUserSchema.parse({ confirmUsername: " User " }).confirmUsername, " User ");
});

test("ZodError 和 issues 都映射为中文提示，原始错误与输入不会进入响应", () => {
  const result = registerSchema.safeParse({ username: "!", email: "wrong", password: "bad" });
  assert.ok(!result.success);
  const error = validationError(result.error, "INVALID_AUTH_INPUT");
  assert.equal(error.code, "INVALID_AUTH_INPUT");
  assert.equal(error.details.fieldErrors.email, "请输入有效的邮箱地址");
  assert.equal(error.details.fieldErrors.emailCode, "请输入邮箱验证码");
  assert.deepEqual(error, validationError(result.error.issues, "INVALID_AUTH_INPUT"));
  assert.doesNotMatch(JSON.stringify(error), /wrong|bad|Invalid input|expected|received/);
  const missing = loginSchema.safeParse({ username: "reader", password: "x" });
  assert.ok(!missing.success);
  assert.equal(validationError(missing.error).code, "CAPTCHA_REQUIRED");
  assert.equal(validationError([{ path: ["suiteId"], message: "Invalid UUID" }], "INVALID_SUITE_ID").message, "方案不存在");
});
