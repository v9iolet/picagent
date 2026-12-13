import assert from "node:assert/strict";
import test from "node:test";
import { createEmailSender } from "@picagent/core/auth/email-sender";

test("production requires both Resend settings and never logs a code", async t => {
  const log = t.mock.method(console, "info", () => {});
  for (const config of [{}, { RESEND_API_KEY: "fake" }, { RESEND_FROM: "studio@example.org" }]) {
    const sender = createEmailSender({ NODE_ENV: "production", AUTH_EMAIL_DEV_LOG: "true", ...config });
    await assert.rejects(sender.send("me@example.org", "register", "012345", 300), { status: 503, code: "EMAIL_SERVICE_NOT_CONFIGURED" });
  }
  assert.equal(log.mock.callCount(), 0);
});

test("development logs only when explicitly enabled and unconfigured", async t => {
  const log = t.mock.method(console, "info", () => {});
  await assert.rejects(createEmailSender({}).send("me@example.org", "register", "012345", 300), { status: 503 });
  await createEmailSender({ AUTH_EMAIL_DEV_LOG: "true" }).send("me@example.org", "register", "012345", 300);
  assert.deepEqual(log.mock.calls[0].arguments, ["[AUTH_DEV_EMAIL_OTP]", "me@example.org", "register", "012345"]);
});

test("configured sender uses the Resend payload in either environment and maps upstream failures", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  for (const NODE_ENV of ["production", "development"]) {
    const env = { NODE_ENV, RESEND_FROM: "PicAgent <studio@example.org>", RESEND_API_KEY: "fake", AUTH_EMAIL_DEV_LOG: "true" };
    let calls = 0;
    const sender = createEmailSender(env, async message => {
      calls++;
      assert.equal(message.from, env.RESEND_FROM);
      assert.equal(message.to, "me@example.org");
      assert.match(message.subject, /修改密码/);
      for (const part of [message.html, message.text]) assert.match(part ?? "", /修改密码.*012345.*5 分钟.*非本人操作/);
      return { error: null };
    });
    await sender.send("me@example.org", "change_password", "012345", 300);
    assert.equal(calls, 1);
    for (const deliver of [async () => ({ error: { name: "validation_error", message: "private" } }), async () => { throw new Error("offline"); }]) {
      await assert.rejects(createEmailSender(env, deliver).send("me@example.org", "register", "000000", 300), { code: "EMAIL_DELIVERY_FAILED", status: 503 });
    }
    assert.deepEqual(warn.mock.calls.slice(-2).map(call => call.arguments[1]), ["validation_error", "Error"]);
  }
});
