import assert from "node:assert/strict";
import test from "node:test";
import { APLUS_MODULES } from "@picagent/shared/aplus";
import { createAplusWorkspace } from "@picagent/web/features/aplus/aplus-draft-store.ts";
import { newAplusDraft, toggleSizePreset } from "@picagent/web/features/aplus/aplus-studio.ts";
import { createReplicaWorkspace } from "@picagent/web/features/replica/replica-draft-store.ts";

function installStorage(t: test.TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const data = new Map<string, string>();
  const value = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, text: string) => data.set(key, text),
    removeItem: (key: string) => data.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  return data;
}

test("A+ 草稿保留高级双端、模块顺序和文案修改，拒绝把二进制预览写入本地配置", t => {
  const data = installStorage(t);
  const workspace = createAplusWorkspace("user:a");
  const draft = newAplusDraft();
  const dual = toggleSizePreset(["aplus_premium_web"], "aplus_premium_mobile");
  assert.deepEqual(dual, ["aplus_premium_web", "aplus_premium_mobile"]);
  assert.deepEqual(toggleSizePreset(dual, "3:4"), ["3:4"]);
  assert.equal(APLUS_MODULES.length, 16);
  draft.config = { ...draft.config, modules: ["usage_scene", "hero"], sizePresets: dual };
  draft.planEdits = [{ moduleCode: "usage_scene", copyRequirements: "通勤途中随手取用" }];
  const input = { routeKey: "suite:1", suiteId: "1", draft };
  workspace.save(input);
  assert.deepEqual(createAplusWorkspace("user:a").store.getState(), input);
  assert.equal(createAplusWorkspace("user:b").store.getState().suiteId, null);
  assert.equal(createAplusWorkspace("guest").store.getState().suiteId, null);
  workspace.save({ ...input, draft: { ...draft, config: { ...draft.config, productInfo: "data:image/png;base64,AAAA" } } });
  assert.doesNotMatch([...data.values()].join(""), /base64/);
  workspace.clear();
  assert.equal(data.size, 0);
});

test("复刻配置通过 Zustand 通知变更，分区恢复与清空不串号", t => {
  installStorage(t);
  const guest = createReplicaWorkspace("guest");
  const user = createReplicaWorkspace("user:a");
  const transitions: string[] = [];
  const stop = guest.subscribe((state, previous) => transitions.push(previous.config.cloneLevel + ">" + state.config.cloneLevel));
  guest.updateConfig({ cloneLevel: "compose", unifiedRequirement: "保留光线" });
  stop();
  user.updateConfig({ productInfo: "保温杯", styleUnified: false });
  assert.deepEqual(transitions, ["high>compose"]);
  assert.deepEqual(createReplicaWorkspace("guest").getState(), guest.getState());
  assert.deepEqual(createReplicaWorkspace("user:a").getState(), user.getState());
  assert.equal(createReplicaWorkspace("user:b").getState().config.productInfo, "");
  guest.clearDraft();
  assert.deepEqual(guest.getState(), guest.getInitialState());
  assert.equal(createReplicaWorkspace("user:a").getState().config.productInfo, "保温杯");
});

test("旧页面的提交完成时可以识别同一账号在新页面改写的草稿", t => {
  installStorage(t);
  const aplus = createAplusWorkspace("user:a");
  const replica = createReplicaWorkspace("user:a");
  replica.updateConfig({ productInfo: "原稿" });
  const sameAplus = aplus.trackDraft();
  const sameReplica = replica.trackDraft();
  createReplicaWorkspace("user:b").updateConfig({ productInfo: "另一个账号" });
  assert.ok(sameAplus() && sameReplica());
  const next = createAplusWorkspace("user:a");
  const draft = newAplusDraft();
  draft.config = { ...draft.config, productInfo: "新页面修改" };
  next.save({ routeKey: "new", suiteId: null, draft });
  createReplicaWorkspace("user:a").updateConfig({ productInfo: "新页面修改" });
  assert.equal(sameAplus(), false);
  assert.equal(sameReplica(), false);
});
