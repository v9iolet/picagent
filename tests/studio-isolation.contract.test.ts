import assert from "node:assert/strict";
import { enforceWorkspaceContext, runWithOwnerUserId, runWithRequestActor, workspaceOwnerId } from "../server/auth/request-actor.js";
import test from "node:test";
import { exerciseStudioIsolation } from "./studio-isolation-fixture.js";

test("五个创作入口、视频素材和图片编辑只读写当前用户的工作区", () => exerciseStudioIsolation());

test("服务启动后工作区必须有显式身份，离线夹具仍可读取自己的无主数据", () => {
  enforceWorkspaceContext();
  assert.throws(workspaceOwnerId, /后台任务缺少所属用户/);
  assert.equal(runWithRequestActor({ kind: "offline_test" }, workspaceOwnerId), null);
  assert.equal(runWithOwnerUserId("owner", workspaceOwnerId), "owner");
});
