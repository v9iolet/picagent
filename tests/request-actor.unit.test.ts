import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AuthService, loadAuthServiceOptionsFromEnv } from "@picagent/core/auth/auth-service";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
  getCurrentActor, resolveRequestActor, requireAdminActor, requireAuthenticatedActor, runWithOwnerUserId, runWithRequestActor, workspaceOwnerId,
} from "@picagent/core/auth/request-actor";

test("并发请求、微任务与请求返回后的异步步骤保留各自的不可变身份", async () => {
  const pending = ["A", "B"].map(userId => {
    const actor = { kind: "user" as const, role: "admin" as const, userId, username: userId, sessionId: userId };
    let background!: Promise<void>;
    runWithRequestActor(actor, () => {
      const current = requireAdminActor();
      assert.ok(Object.isFrozen(current));
      background = nextTurn().then(async () => {
        await Promise.resolve();
        assert.equal(requireAuthenticatedActor(), current);
        assert.ok(current.kind === "user");
        assert.equal(current.userId, userId);
      });
    });
    actor.userId = "changed";
    return background;
  });
  await Promise.all(pending);
  assert.throws(() => requireAuthenticatedActor(), { code: "UNAUTHORIZED", status: 401 });
});

test("工作区归属取自当前用户，离线夹具匹配空归属，访客被拒绝", () => {
  assert.equal(runWithOwnerUserId("owner", workspaceOwnerId), "owner");
  assert.equal(runWithRequestActor({ kind: "offline_test" }, workspaceOwnerId), null);
  assert.throws(() => runWithRequestActor({ kind: "guest" }, workspaceOwnerId), { code: "UNAUTHORIZED" });
});

test("后台任务只继承指定归属，离线兼容权限局限于显式上下文", async () => {
  await runWithRequestActor({ kind: "offline_test" }, async () => {
    assert.equal(requireAdminActor().kind, "offline_test");
    await runWithOwnerUserId("owner", async () => {
      await nextTurn();
      assert.deepEqual(requireAuthenticatedActor(), { kind: "user", role: "user", userId: "owner", sessionId: "", username: "" });
      assert.throws(() => requireAdminActor(), { code: "FORBIDDEN", status: 403 });
    });
    assert.equal(getCurrentActor().kind, "offline_test");
  });
  assert.throws(() => runWithOwnerUserId("", () => assert.fail()));
  assert.deepEqual(getCurrentActor(), { kind: "guest" });
});

for (const state of ["禁用", "软删除", "会话过期"]) {
  test(state + "后，旧会话解析为访客", async () => {
    let now = new Date("2026-01-01T00:00:00Z");
    const repository = new MemoryAuthRepository();
    const service = new AuthService(repository, { ...loadAuthServiceOptionsFromEnv({}), now: () => now });
    const user = await repository.createUser("tester", null, null, "unused", now);
    const token = "a".repeat(64);
    const expiresAt = new Date(now.getTime() + 60_000);
    await repository.createSession({ userId: user.id, tokenHash: createHash("sha256").update(token).digest("hex"), now, expiresAt });
    const headers = { cookie: "picagent_session=" + token };
    assert.equal((await resolveRequestActor(service, headers)).kind, "user");
    if (state === "禁用") await repository.changeStatus(user.id, "disabled");
    if (state === "软删除") await repository.softDeleteUser(user.id, now);
    if (state === "会话过期") now = expiresAt;
    assert.deepEqual(await resolveRequestActor(service, headers), { kind: "guest" });
  });
}
