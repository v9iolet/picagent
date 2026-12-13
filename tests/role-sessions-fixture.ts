import assert from "node:assert/strict";
import { AuthService, loadAuthServiceOptionsFromEnv } from "@picagent/core/auth/auth-service";
import { hashPassword } from "@picagent/core/auth/password";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";

import type { AuthRepository } from "@picagent/core/auth/types";

export async function createRoleSessions(repo: AuthRepository = new MemoryAuthRepository()) {
  const password = "fixture-password";
  const mailbox = new Map<string, string>();
  const service = new AuthService(repo, {
    ...loadAuthServiceOptionsFromEnv({}), adminPassword: password, generateCaptchaCode: () => "AB2Z",
    emailSender: { async send(email, _purpose, code) { mailbox.set(email, code); } },
  });
  await service.ensureDefaultAdmin();
  await repo.createUser("reader", null, "reader@example.org", hashPassword(password), new Date());
  async function login(username: string) {
    const { captchaId } = await service.createCaptcha();
    const result = await service.login({ username, password, captchaId, captchaCode: "AB2Z" });
    assert.ok(result.ok);
    return { cookie: result.setCookie.split(";")[0] };
  }
  async function addReader(username: string) {
    const email = username + "@example.org";
    const { captchaId } = await service.createCaptcha();
    await service.sendCode({ email, purpose: "register", captchaId, captchaCode: "AB2Z" }, {});
    const result = await service.register({ email, username, password, emailCode: mailbox.get(email) }, {});
    return { cookie: result.setCookie.split(";")[0] };
  }
  return { service, repo, login, addReader, reader: await login("reader"), admin: await login("admin") };
}
