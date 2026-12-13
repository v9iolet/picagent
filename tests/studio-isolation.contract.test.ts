import { randomUUID } from "node:crypto";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import assert from "node:assert/strict";
import { enforceWorkspaceContext, runWithOwnerUserId, runWithRequestActor, workspaceOwnerId } from "@picagent/core/auth/request-actor";
import test from "node:test";
import { exerciseStudioIsolation } from "./studio-isolation-fixture.js";

test("五个创作入口、视频素材和图片编辑只读写当前用户的工作区", () => exerciseStudioIsolation());

test("服务启动后工作区必须有显式身份，离线夹具仍可读取自己的无主数据", async t => {
  t.after(() => enforceWorkspaceContext(false));
  enforceWorkspaceContext();
  assert.throws(workspaceOwnerId, /后台任务缺少所属用户/);
  assert.equal(runWithRequestActor({ kind: "offline_test" }, workspaceOwnerId), null);
  assert.equal(runWithOwnerUserId("owner", workspaceOwnerId), "owner");

  const suites = new MemorySuiteRepository();
  const videos = new MemoryViralVideoRepository();
  const versionId = randomUUID();
  await runWithRequestActor({ kind: "offline_test" }, async () => {
    const { id: suiteId } = await suites.createSuite("离线批次", undefined, "viral_video");
    const taskId = randomUUID();
    await videos.createBatch({ suiteId, inputSnapshot: {}, productCardSnapshot: null, hookSnapshot: null,
      creatorSnapshot: null, planSnapshot: null }, []);
    await videos.addTask({ id: taskId, suiteId, ordinal: 1, title: "视频", scriptType: "custom", storyboardSummary: "", postCopy: null });
    await videos.addVersion({ id: versionId, suiteId, taskId, versionNo: 1, status: "running", videoPrompt: "视频",
      providerTaskId: "offline-task", inputSnapshot: {}, promptTemplateSnapshot: {} });
  });
  assert.deepEqual((await videos.listInFlightVersions(suites)).map(v => v.id), [versionId]);
});
