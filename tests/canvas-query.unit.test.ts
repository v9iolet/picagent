import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { canvasInterval, canvasQuery } from "@picagent/web/features/canvas/canvas-query.ts";
import type { ApiWorkbench } from "@picagent/web/api/client.ts";

// Query is a web dependency. Run real observers with client-side scheduling in Node.
const { QueryClient, QueryObserver, environmentManager, focusManager } =
  createRequire(import.meta.resolve("@picagent/web/lib/query.ts"))("@tanstack/react-query");

function board(task = "generated", child = "generated", origin = "canvas") {
  return { suite: { origin }, tasks: [{ status: task }], imageEditChildren: [{ task: { status: child } }] } as ApiWorkbench;
}

function observe(t: TestContext, load: typeof fetch, background = false) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  t.mock.method(globalThis, "fetch", load);
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  client.mount();
  const options = canvasQuery("user:a", "one");
  const observer = new QueryObserver(client, {
    ...options, retry: false, gcTime: Infinity,
    ...(background && { refetchIntervalInBackground: true }),
  });
  const stop = observer.subscribe(() => {});
  t.after(() => {
    stop();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
    environmentManager.setIsServer(() => true);
  });
  return { observer, stop, client };
}

test("画布按账号和方案隔离，访客、终态和工作台专属来源禁用轮询", () => {
  const options = canvasQuery("user:a", "one");
  assert.equal(options.staleTime, 0);
  assert.equal(options.refetchIntervalInBackground, false);
  assert.equal(canvasQuery("guest", "one").enabled, false);
  assert.notDeepEqual(options.queryKey, canvasQuery("user:b", "one").queryKey);
  assert.notDeepEqual(options.queryKey, canvasQuery("user:a", "two").queryKey);
  assert.equal(canvasInterval(), false);
  for (const status of ["failed", "generated", "pending", "archived"]) assert.equal(canvasInterval(board(status, status)), false);
  for (const origin of ["replica", "aplus", "viral_video"]) {
    assert.equal(canvasInterval(board("generating", "generating", origin)), false);
  }
});

test("首次读取后按 1800ms 间隔刷新，普通任务和编辑子卡均结束后停止", async t => {
  const results = [board("generating"), board("generated", "generating"), board()];
  let calls = 0;
  observe(t, async () => Response.json({ data: results[calls++] }));
  await setImmediate();
  t.mock.timers.tick(1799);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(calls, 2);
  t.mock.timers.tick(1800);
  await setImmediate();
  assert.equal(calls, 3);
  t.mock.timers.tick(9000);
  assert.equal(calls, 3);
});

test("切换画布取消旧请求，旧回包不能回填或重启轮询", async t => {
  const pending = Promise.withResolvers<Response>();
  const signals: AbortSignal[] = [];
  const { observer, client } = observe(t, async (path, init) => {
    signals.push(init!.signal!);
    return String(path).includes("/one/") ? pending.promise : Response.json({ data: board() });
  });
  t.mock.timers.tick(5400);
  assert.equal(signals.length, 1);
  observer.setOptions(canvasQuery("user:a", "two"));
  assert.ok(signals[0].aborted);
  pending.resolve(Response.json({ data: board("generating") }));
  await setImmediate();
  t.mock.timers.tick(5400);
  assert.equal(signals.length, 2);
  assert.equal(client.getQueryData(canvasQuery("user:a", "one").queryKey), undefined);
  assert.deepEqual(observer.getCurrentResult().data, board());
});

test("刷新失败通知调用方，下一轮恢复读取", async t => {
  let calls = 0;
  const failure = new Error("network");
  const { observer } = observe(t, async () => {
    if (++calls === 2) throw failure;
    return Response.json({ data: calls === 1 ? board("generating") : board() });
  });
  await setImmediate();
  t.mock.timers.tick(1800);
  await setImmediate();
  assert.equal(observer.getCurrentResult().error, failure);
  t.mock.timers.tick(1800);
  await setImmediate();
  assert.equal(calls, 3);
  assert.equal(observer.getCurrentResult().error, null);
});

test("后台暂停、重新聚焦立即刷新，卸载取消请求并停止响应聚焦", async t => {
  const signals: AbortSignal[] = [];
  const { observer, stop } = observe(t, async (_, init) => {
    signals.push(init!.signal!);
    if (signals.length === 1) return Response.json({ data: board("generating") });
    return new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
  });
  await setImmediate();
  focusManager.setFocused(false);
  t.mock.timers.tick(9000);
  assert.equal(signals.length, 1);
  focusManager.setFocused(true);
  await setImmediate();
  assert.equal(signals.length, 2);
  stop();
  assert.ok(signals[1].aborted);
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await setImmediate();
  t.mock.timers.tick(9000);
  assert.equal(signals.length, 2);
  assert.equal(observer.getCurrentResult().error, null);
});

test("Query 显式开启后台刷新时仍可按间隔读取", async t => {
  let calls = 0;
  const { stop } = observe(t, async () => {
    calls++;
    return Response.json({ data: board("generating") });
  }, true);
  await setImmediate();
  focusManager.setFocused(false);
  t.mock.timers.tick(1800);
  await setImmediate();
  assert.equal(calls, 2);
  stop();
  t.mock.timers.tick(1800);
  assert.equal(calls, 2);
});
