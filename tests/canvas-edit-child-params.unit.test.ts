import assert from "node:assert/strict";
import test from "node:test";
import { resolveEditChildDisplay } from "../apps/web/src/features/canvas/edit-child-params.ts";
import type { ApiSuiteTask, ApiWorkbench } from "../apps/web/src/api/types.ts";

function makeTask(id: string, imageType: "main" | "detail", generationParams: Record<string, unknown>): ApiSuiteTask {
  return {
    id,
    suiteId: "suite-1",
    planSnapshotId: null,
    planItemId: null,
    ordinal: 1,
    imageType,
    title: "测试任务",
    purpose: "测试",
    promptDraft: "测试提示词",
    promptRevision: 1,
    sourceInputImageId: null,
    generationParams,
    status: "generated",
    archivedAt: null,
    createdAt: "2026-12-18T00:00:00Z",
    updatedAt: "2026-12-18T00:00:00Z",
    versions: [],
    attempts: [],
    slots: [],
  };
}

test("inherits ratio, size, quality and imageType from 1:1 main parent card", () => {
  const child = {
    task: { id: "child-1", sourceCardId: "task-main", summary: "AI 改图", status: "failed" },
    snapshot: { operations: [{ type: "re_edit", payload: { prompt: "优化光影" } }] },
    attempts: [],
    versions: [],
  };
  const wb: Pick<ApiWorkbench, "tasks" | "imageEditChildren"> = {
    tasks: [makeTask("task-main", "main", { ratio: "1:1", size: "2K", quality: "high" })],
    imageEditChildren: [child],
  };
  assert.deepEqual(resolveEditChildDisplay(wb, child), {
    imageType: "main",
    generationParams: { ratio: "1:1", size: "2K", quality: "high" },
  });
});

test("walks multi-hop edit-child lineage and respects outpaint targetRatio override", () => {
  const child1 = {
    task: { id: "child-1", sourceCardId: "task-main", summary: "扩图", status: "succeeded" },
    snapshot: { operations: [{ type: "outpaint", payload: { targetRatio: "16:9" } }] },
    attempts: [],
    versions: [],
  };
  const child2 = {
    task: { id: "child-2", sourceCardId: "child-1", summary: "AI 改图", status: "generating" },
    snapshot: { operations: [{ type: "re_edit", payload: { prompt: "微调" } }] },
    attempts: [],
    versions: [],
  };
  const wb: Pick<ApiWorkbench, "tasks" | "imageEditChildren"> = {
    tasks: [makeTask("task-main", "main", { ratio: "1:1", size: "1K", quality: "medium" })],
    imageEditChildren: [child1, child2],
  };
  assert.deepEqual(resolveEditChildDisplay(wb, child2), {
    imageType: "main",
    generationParams: { ratio: "16:9", size: "1K", quality: "medium" },
  });
});

test("falls back to version pixel dimensions when parent has no ratio and guards against cycles", () => {
  const child = {
    task: { id: "child-loop", sourceCardId: "child-loop", summary: "AI 改图", status: "succeeded", currentVersionId: "v1" },
    snapshot: null,
    attempts: [],
    versions: [{ id: "v1", versionNumber: 1, width: 1024, height: 1024 }],
  };
  const wb: Pick<ApiWorkbench, "tasks" | "imageEditChildren"> = {
    tasks: [],
    imageEditChildren: [child],
  };
  assert.deepEqual(resolveEditChildDisplay(wb, child), {
    imageType: "detail",
    generationParams: { ratio: "1:1" },
  });
});
