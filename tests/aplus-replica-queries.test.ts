import assert from "node:assert/strict";
import test from "node:test";
import { createQueryClient, queryKeys } from "@picagent/web/lib/query.ts";
import {
  aplusCache, aplusInterval, aplusKeys, aplusOptions,
} from "@picagent/web/features/aplus/aplus-queries.ts";
import {
  replicaCache, replicaInterval, replicaKeys, replicaOptions,
} from "@picagent/web/features/replica/replica-queries.ts";

for (const [origin, keys, interval, options, cache] of [
  ["aplus", aplusKeys, aplusInterval, aplusOptions, aplusCache],
  ["replica", replicaKeys, replicaInterval, replicaOptions, replicaCache],
] as const) {
  test(`${origin} 只在前台轮询处理中的批次与单卡，确认和终态暂停`, () => {
    assert.equal(options("guest", "batch").enabled, false);
    assert.equal(options("user:a").enabled, false);
    const active = options("user:a", "batch");
    assert.equal(active.enabled, true);
    assert.equal(active.staleTime, 0);
    assert.equal(active.refetchIntervalInBackground, false);
    assert.equal(interval(), false);
    for (const status of ["running", "waiting_human_input", "completed", "failed", "partial_failed"]) {
      const tick = (taskStatus: string) => interval({
        pipeline: { status }, cards: [{ taskStatus }],
      } as Parameters<typeof aplusInterval>[0] & Parameters<typeof replicaInterval>[0]);
      assert.equal(Boolean(tick("generated")), status === "running", status);
      assert.equal(Boolean(tick("failed")), status === "running", status);
      assert.ok(tick("generating"));
      assert.ok(tick("refining"));
    }
  });

  test(`${origin} 切批次可取消网络请求，失效和删除只影响当前账号的目标批次与同域历史`, async t => {
    const client = createQueryClient();
    t.after(() => client.clear());
    const target = keys.state("user:a", "one");
    const affected = [target, ...["", "随行杯"].map(q => queryKeys.historyPages("user:a", origin, q))];
    const unaffected = [
      keys.state("user:b", "one"), keys.state("user:a", "two"),
      queryKeys.historyPages("user:b", origin, ""),
      queryKeys.historyPages("user:a", origin === "aplus" ? "replica" : "aplus", ""),
      queryKeys.suite("user:a", "one"),
    ];
    for (const key of [...affected, ...unaffected]) client.setQueryData(key, {});
    const controller = Promise.withResolvers<AbortSignal>();
    t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      const signal = init.signal!;
      controller.resolve(signal);
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
    const fetchBatch = origin === "aplus" ? client.fetchQuery(aplusOptions("user:a", "one"))
      : client.fetchQuery(replicaOptions("user:a", "one"));
    const signal = await controller.promise;
    assert.equal(signal.aborted, false);
    const actions = cache(client, "user:a");
    await actions.refresh("one");
    assert.deepEqual(await fetchBatch, {}, "取消后沿用上一次成功的缓存");
    assert.equal(signal.aborted, true);
    for (const key of affected) assert.equal(client.getQueryState(key)?.isInvalidated, true);
    actions.remove("one");
    assert.equal(client.getQueryState(target), undefined);
    for (const key of unaffected) assert.equal(client.getQueryState(key)?.isInvalidated, false);
  });
}
