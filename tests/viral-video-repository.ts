import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { ViralVideoRepository } from "@picagent/core/repositories/viral-video-repository";

export async function exerciseViralBatch(repo: ViralVideoRepository, suiteId: string, withImage: boolean) {
  const batch = { suiteId, inputSnapshot: { durationSeconds: 10 }, productCardSnapshot: null,
    hookSnapshot: null, creatorSnapshot: null, planSnapshot: null };
  const image = { id: randomUUID(), suiteId, ordinal: 1, filename: "shoe.png", mimeType: "image/png",
    sha256: "a".repeat(64), width: 24, height: 24, objectKey: "original.png", thumbnailObjectKey: "thumb.png" };
  await repo.createBatch(batch, withImage ? [image] : []);
  assert.deepEqual(await repo.getBatch(suiteId), batch);
  assert.deepEqual(await repo.listProductImages(suiteId), withImage ? [image] : []);

  const task = { id: randomUUID(), suiteId, ordinal: 1, title: "开箱", scriptType: "unboxing", storyboardSummary: "展示商品", postCopy: null };
  await repo.addTask(task);
  await repo.addTask({ ...task, id: randomUUID(), ordinal: 2, title: "测评" });
  const version = { id: randomUUID(), suiteId, taskId: task.id, versionNo: 1, status: "completed" as const,
    inputSnapshot: {}, promptTemplateSnapshot: {}, videoPrompt: "打开包装", posterObjectKey: "cover.png" };
  await repo.addVersion(version);
  await repo.addVersion({ ...version, id: randomUUID(), versionNo: 2, posterObjectKey: "cover2.png" });
  assert.deepEqual((await repo.listTasks(suiteId)).map(t => t.title), ["开箱", "测评"]);
  const versions = await repo.listVersions(task.id);
  const { createdAt, ...storedVersion } = versions[0];
  assert.ok(createdAt && Number.isFinite(Date.parse(createdAt)));
  assert.deepEqual(storedVersion, {
    ...version, renderedPrompt: null, providerTaskId: null, channelSnapshot: null, modelId: null, videoObjectKey: null,
    mimeType: null, byteSize: null, durationSeconds: null, aspectRatio: null, resolution: null, errorCode: null,
    errorMessage: null, submittedAt: null, completedAt: null,
  });
  assert.deepEqual(versions.map(v => [v.versionNo, v.posterObjectKey, v.videoPrompt]),
    [[1, "cover.png", version.videoPrompt], [2, "cover2.png", version.videoPrompt]]);
  assert.deepEqual(await repo.getFeedSummary(suiteId), {
    titles: ["开箱", "测评"], completedCount: 1, coverKey: withImage ? "thumb.png" : "cover.png",
  });
  return { task, version };
}
