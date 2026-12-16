import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { defaultHookMetadata, formatHookDuration } from "@picagent/shared/viral-video-hooks";
import type { ViralBatchState, ViralVersion } from "@picagent/web/api/viral-video.ts";
import { resolveVideoDuration } from "@picagent/web/features/viral-video/DurationSlider.tsx";
import { readHookMetadata } from "@picagent/web/features/viral-video/hooks/hook-metadata.ts";
import { createVideoDraftStore } from "@picagent/web/features/viral-video/viral-video-draft-store.ts";
import { videoInterval, videoKeys } from "@picagent/web/features/viral-video/viral-video-queries.ts";
import { createQueryClient, switchQueryScope } from "@picagent/web/lib/query.ts";

test("4–30 秒按索引逐秒选择，只保留首尾和两处中间刻度", () => {
  const values = Array.from({ length: 27 }, (_, i) => i + 4);
  for (const [index, seconds] of values.entries()) {
    const selection = resolveVideoDuration(values, seconds);
    assert.equal(selection.index, index);
    assert.equal(selection.durations[index], seconds);
    assert.deepEqual(selection.anchors, [0, 9, 17, 26]);
  }
  assert.equal(resolveVideoDuration(values, 31).durationSeconds, 10);
});

test("离散时长先去重升序，五档以内全部可点，草稿失效时取最接近 10 秒的档位", () => {
  const values = [15, 8, 5, 8, 10];
  assert.deepEqual(resolveVideoDuration(values, 8), {
    durations: [5, 8, 10, 15], durationSeconds: 8, index: 1, anchors: [0, 1, 2, 3],
  });
  assert.deepEqual(resolveVideoDuration([...values, 20], 20).anchors, [0, 1, 2, 3, 4]);
  assert.equal(resolveVideoDuration([5, 8, 15], 14).durationSeconds, 8);
});

test("单档和未配置时长都没有可跳转的刻度", () => {
  assert.deepEqual(resolveVideoDuration([6, 6], 10), {
    durations: [6], durationSeconds: 6, index: 0, anchors: [],
  });
  assert.deepEqual(resolveVideoDuration([], 10), {
    durations: [], durationSeconds: undefined, index: -1, anchors: [],
  });
});

test("钩子时长保留一位小数", () => {
  assert.equal(formatHookDuration(5), "5.0s");
  assert.equal(formatHookDuration(4.86), "4.9s");
});

test("管理钩子时保留原有标签，区分未标注和第零秒，可清空所有标注", () => {
  const original = { ...defaultHookMetadata(), techniques: ["侧光，推近"], markets: ["china"], revealAtMs: 500 };
  const data = new FormData();
  data.set("speechMode", "none");
  data.set("aspectRatio", "9:16");
  data.set("techniques", "侧光，推近");
  data.set("productCategories", " 饮具、厨具,饮具， ");
  data.set("revealAt", "0");
  assert.deepEqual(readHookMetadata(data, original), {
    ...defaultHookMetadata(), techniques: ["侧光，推近"], productCategories: ["饮具", "厨具"], revealAtMs: 0,
  });
  data.set("productCategories", "长".repeat(65));
  assert.throws(() => readHookMetadata(data, original), /64 字/);
  data.set("productCategories", "");
  data.set("techniques", "");
  data.set("revealAt", "");
  assert.deepEqual(readHookMetadata(data, original), defaultHookMetadata());
});

test("揭晓时刻去除首尾空白，非法数值单独提示", () => {
  const data = new FormData();
  data.set("speechMode", "none");
  data.set("aspectRatio", "9:16");
  data.set("revealAt", "  \t ");
  assert.equal(readHookMetadata(data).revealAtMs, null);
  data.set("revealAt", " 1.001 ");
  assert.equal(readHookMetadata(data).revealAtMs, 1001);
  for (const invalid of ["-1", "abc", "0.0001"]) {
    data.set("revealAt", invalid);
    assert.throws(() => readHookMetadata(data), /揭晓时刻.*非负秒数.*3 位小数/);
  }
});

test("爆款视频编剧、排队或渲染时轮询，所有版本结束后停止", () => {
  const interval = (status: string, ...versions: ViralVersion["status"][]) => videoInterval({
    run: { status }, tasks: [{ versions: versions.map(status => ({ status })) }],
  } as ViralBatchState);
  assert.equal(videoInterval(), false);
  assert.ok(interval("running"));
  assert.ok(interval("completed", "completed", "pending"));
  assert.ok(interval("partial_failed", "running", "failed"));
  assert.equal(interval("completed", "completed", "completed"), false);
  assert.equal(interval("partial_failed", "failed", "completed"), false);
  assert.equal(interval("failed"), false);
});

test("个人达人变动只刷新本账号的个人列表，切换账号清空视频缓存", async () => {
  const client = createQueryClient();
  const mine = videoKeys.creators("user:a", "mine");
  const others = [
    videoKeys.creators("user:b", "mine"), videoKeys.creators("user:a", "system"),
    videoKeys.creators("guest", "system"), videoKeys.batch("user:a", "batch"), videoKeys.hooks("user:a"),
  ];
  for (const key of [mine, ...others]) client.setQueryData([...key, "detail"], {});
  await client.invalidateQueries({ queryKey: mine });
  assert.equal(client.getQueryState([...mine, "detail"])?.isInvalidated, true);
  for (const key of others) assert.equal(client.getQueryState([...key, "detail"])?.isInvalidated, false);
  switchQueryScope(client, "user:a", "user:b");
  assert.equal(client.getQueryCache().getAll().length, 0);
});

function storage(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  return data;
}

test("爆款视频草稿分区恢复，清空的访客输入不会覆盖登录草稿", t => {
  const data = storage(t);
  const guest = createVideoDraftStore("guest");
  guest.patch({ sellingPoints: "草稿", viralTypes: { demo: 1 } });
  assert.equal(createVideoDraftStore("guest").readDraft().sellingPoints, "草稿");
  guest.patch({ sellingPoints: "", viralTypes: { demo: 0 } });
  assert.equal(data.size, 0);
  const user = createVideoDraftStore("user:a");
  user.patch({
    images: [{ id: "group/img", filename: "杯子.jpg" }],
    card: { cardId: "card", revision: 3, name: "杯子", coverThumbnailUrl: null },
    creationMode: "custom_script", customScript: "拧开杯盖", customScriptCount: 5, needPostCopy: false,
    market: "japan", language: "ja", platformRatio: "taobao-1:1", resolution: "1080p", durationSeconds: 8,
  });
  assert.deepEqual(createVideoDraftStore("user:a").readDraft(), user.readDraft());
  assert.equal(createVideoDraftStore("user:b").readDraft().images.length, 0);
  assert.equal(createVideoDraftStore("guest").readDraft().card, null);
  user.patch({ sellingPoints: "data:image/jpeg;base64,YQ==" });
  assert.doesNotMatch([...data.values()].join(""), /base64/);
});

test("离开页面后提交与删除的迟到响应只更新原批次指针，保留新草稿", t => {
  storage(t);
  const first = createVideoDraftStore("user:a");
  first.patch({ sellingPoints: "原稿" });
  const submitted = first.readDraft();
  first.rememberSubmittedBatch(submitted, "old");
  const next = createVideoDraftStore("user:a");
  assert.equal(next.readDraft().suiteId, "old");
  next.patch({ sellingPoints: "新稿" });
  first.clearDraftSuiteId("old");
  assert.equal(createVideoDraftStore("user:a").readDraft().sellingPoints, "新稿");
  assert.equal(createVideoDraftStore("user:a").readDraft().suiteId, undefined);
  next.patch({ suiteId: "new" });
  first.rememberSubmittedBatch(submitted, "old");
  first.clearDraftSuiteId("old");
  assert.equal(createVideoDraftStore("user:a").readDraft().suiteId, "new");
});
