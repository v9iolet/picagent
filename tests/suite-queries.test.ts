import assert from "node:assert/strict";
import test from "node:test";
import { suiteInterval } from "@picagent/web/components/suite-studio/suite-queries.ts";
import type { Pipeline, StudioState } from "@picagent/web/components/suite-studio/studio.ts";
import { createQueryClient, queryKeys } from "@picagent/web/lib/query.ts";

function interval(
  status: Pipeline["status"],
  taskStatus?: StudioState["cards"][number]["taskStatus"],
  listingStatus?: NonNullable<StudioState["listingCopy"]>["status"],
) {
  return suiteInterval({
    pipeline: { status },
    cards: taskStatus ? [{ taskStatus }] : [],
    listingCopy: listingStatus ? { status: listingStatus } : null,
  } as StudioState);
}

test("套图在规划和生成中轮询，终态、白底决策与补录等待时停止", () => {
  assert.equal(suiteInterval(), false);
  assert.ok(interval("running"));
  for (const status of ["completed", "failed", "partial_failed", "waiting_human_input", "waiting_base_refine_decision"] as const) {
    assert.equal(interval(status), false, status);
  }
});

test("独立的单卡重绘、精修或文案任务结束后停止刷新批次", () => {
  assert.ok(interval("partial_failed", "generating"));
  assert.ok(interval("completed", "refining"));
  assert.ok(suiteInterval({ pipeline: { status: "completed" }, cards: [{ visualAuditPending: true }] } as StudioState));
  assert.ok(interval("completed", "generated", "running"));
  assert.equal(interval("completed", "generated", "succeeded"), false);
  assert.equal(interval("partial_failed", "failed", "failed"), false);
});

test("套图历史失效范围只覆盖当前账号的套图分页、搜索与最近批次", async () => {
  const client = createQueryClient();
  const affected = [
    queryKeys.latestSuite("user:a"),
    queryKeys.historyPages("user:a", "suite_studio", ""),
    queryKeys.historyPages("user:a", "suite_studio", "保温杯"),
  ];
  const unrelated = [
    queryKeys.historyPages("user:b", "suite_studio", ""),
    queryKeys.historyPages("user:a", "replica", ""),
    queryKeys.suite("user:a", "current"),
    queryKeys.listing("user:a", "current", "copy"),
  ];
  for (const key of [...affected, ...unrelated]) client.setQueryData(key, {});
  await client.invalidateQueries({ queryKey: queryKeys.history("user:a", "suite_studio") });
  for (const key of affected) assert.equal(client.getQueryState(key)?.isInvalidated, true);
  for (const key of unrelated) assert.equal(client.getQueryState(key)?.isInvalidated, false);
  client.clear();
});
