import assert from "node:assert/strict";
import test from "node:test";
import { authApi } from "@picagent/web/api/auth.ts";
import { ApiHttpError } from "@picagent/web/api/http.ts";

test("邮箱发码客户端按用途提交图形码，保留服务端返回的剩余冷却秒数", async t => {
  const input = { purpose: "bind_email" as const, email: "designer@example.test", captchaId: "challenge", captchaCode: "ABCD" };
  t.mock.method(globalThis, "fetch", async (path: string, options: RequestInit) => {
    assert.equal(path, "/api/auth/email/send-code");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "same-origin");
    assert.deepEqual(JSON.parse(String(options.body)), input);
    return Response.json({ error: { code: "EMAIL_CODE_COOLDOWN", message: "请稍后重试", details: { retryAfterSeconds: 37 } } },
      { status: 429 });
  });
  await assert.rejects(authApi.sendEmailCode(input), error =>
    error instanceof ApiHttpError && error.code === "EMAIL_CODE_COOLDOWN" && error.details?.retryAfterSeconds === 37);
});
