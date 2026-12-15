import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import test from "node:test";
import {
  createSuiteWorkspaceStore,
  isConfigDirty,
  LAST_SUITE_STORAGE_KEY,
  SUITE_WORKSPACE_STORAGE_KEY,
  type StorageLike,
} from "@picagent/web/components/suite-studio/suite-draft-store.ts";
import { SUITE_PLATFORM_DEFAULTS } from "@picagent/shared/platform-main-background";
import { fromRun, initialConfig, updateSuiteConfig, type Config } from "@picagent/web/components/suite-studio/studio.ts";

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

test("16 个平台联动市场、语言和计数，手改锁逐项生效并随草稿恢复", () => {
  assert.equal(Object.keys(SUITE_PLATFORM_DEFAULTS).length, 16);
  const domestic = updateSuiteConfig(initialConfig, { mode: "custom", platform: "taobao" });
  assert.deepEqual([domestic.outputLanguage, domestic.targetMarket], ["中文", "中国"]);
  assert.deepEqual(domestic.counts, { main: 0, selling_points: 3, lifestyle: 2, other: 2 });
  const manualMarket = updateSuiteConfig(domestic, { targetMarket: "德国" });
  assert.equal(updateSuiteConfig(manualMarket, { platform: "shopee" }).outputLanguage, "德语");
  const raised = updateSuiteConfig(domestic, { counts: { ...domestic.counts, main: 1 } });
  const lowered = updateSuiteConfig(raised, { counts: domestic.counts });
  const required = updateSuiteConfig(lowered, { platform: "amazon" });
  assert.equal(required.counts.main, 1);
  assert.equal(updateSuiteConfig(required, { platform: "jd" }).counts.main, 0);
  const edited = updateSuiteConfig(domestic, {
    outputLanguage: "日语", textOverlayMode: "none", productDomain: "apparel", counts: { ...domestic.counts, selling_points: 4 },
  });
  const storage = createMemoryStorage();
  createSuiteWorkspaceStore(storage).updateConfig(edited);
  const restored = createSuiteWorkspaceStore(storage).getSnapshot().config;
  const overseas = updateSuiteConfig(restored, { platform: "amazon" });
  assert.deepEqual([overseas.outputLanguage, overseas.targetMarket], ["日语", "美国"]);
  assert.deepEqual(overseas.counts, { main: 1, selling_points: 4, lifestyle: 2, other: 1 });
  assert.equal(overseas.textOverlayMode, "none");
  assert.equal(overseas.productDomain, "apparel");
  const market = updateSuiteConfig(overseas, { targetMarket: "日本" });
  assert.equal(updateSuiteConfig(market, { platform: "jd" }).targetMarket, "日本");
  assert.equal(fromRun(null).textOverlayMode, "standard");
});

test("默认淘宝时，首次改张数只锁定手改项，访客未编辑时仍为空草稿", () => {
  const visible = updateSuiteConfig(initialConfig, { platform: "taobao" });
  for (const key of ["main", "other"] as const) {
    const counts = { ...visible.counts, [key]: 1 };
    const edited = updateSuiteConfig(initialConfig, { counts }, visible.counts);
    assert.deepEqual(edited.platformOverrides, { [key]: 1 });
    assert.deepEqual(updateSuiteConfig(edited, { platform: "taobao" }).counts, counts);
    assert.equal(isConfigDirty(edited, "taobao"), true);
  }
  assert.equal(isConfigDirty(updateSuiteConfig(initialConfig, { sellingPoints: "" }, visible.counts), "taobao"), false);
});

test("历史补图移除、重置和切换时释放预览，草稿不会保存临时图", () => {
  const storage = createMemoryStorage();
  const workspace = createSuiteWorkspaceStore(storage);
  workspace.setActiveSuite("first");
  const images = ["A", "B", "C"].map(id => {
    const file = new File(["sample"], id + ".png");
    return { id, file, originalFilename: file.name, thumbnailPreviewUrl: URL.createObjectURL(file) };
  });
  workspace.selection.setState({ excluded: ["original"], supplements: images.slice(0, 2) });
  workspace.updateConfig(initialConfig);
  assert.deepEqual(createSuiteWorkspaceStore(storage).selection.getState(), { excluded: [], supplements: [] });
  workspace.selection.setState({ supplements: [images[1]] });
  assert.equal(resolveObjectURL(images[0].thumbnailPreviewUrl), undefined);
  assert.ok(resolveObjectURL(images[1].thumbnailPreviewUrl));
  workspace.selection.reset();
  assert.equal(resolveObjectURL(images[1].thumbnailPreviewUrl), undefined);
  workspace.selection.setState({ excluded: ["original"], supplements: [images[2]] });
  workspace.setActiveSuite("second");
  assert.deepEqual(workspace.selection.getState(), { excluded: [], supplements: [] });
  assert.equal(resolveObjectURL(images[2].thumbnailPreviewUrl), undefined);
});

test("empty initial snapshot and isConfigDirty detection", () => {
  const storage = createMemoryStorage();
  const store = createSuiteWorkspaceStore(storage);
  const snap = store.getSnapshot();

  assert.equal(snap.activeSuiteId, null);
  assert.equal(snap.configSuiteId, null);
  assert.equal(snap.hasLocalConfigEdits, false);
  assert.equal(snap.clone, false);
  assert.deepEqual(snap.config, initialConfig);
  assert.equal(isConfigDirty(snap.config), false);
  assert.equal(snap.config.visualQc, false);
  assert.equal(isConfigDirty({ ...initialConfig, visualQc: true }), true);

  assert.equal(isConfigDirty({ ...initialConfig, sellingPoints: "核心卖点" }), true);
  assert.equal(isConfigDirty({ ...initialConfig, mode: "custom" }), true);
  assert.equal(isConfigDirty({ ...initialConfig, listingCopy: true }), true);
  assert.equal(isConfigDirty({ ...initialConfig, productCardId: "card-1" }), true);
  assert.equal(
    isConfigDirty({ ...initialConfig, counts: { ...initialConfig.counts, lifestyle: 4 } }),
    true,
  );
  assert.equal(isConfigDirty({ ...initialConfig, platform: "amazon" }, "amazon"), false);
  assert.equal(isConfigDirty({ ...initialConfig, platform: "taobao" }, "amazon"), true);
});

test("unuploaded config draft persists and restores across new store instance", () => {
  const storage = createMemoryStorage();
  const store1 = createSuiteWorkspaceStore(storage);

  const draftConfig: Config = {
    ...initialConfig,
    platform: "amazon",
    sellingPoints: "产品名称：无线耳机\n核心卖点：主动降噪",
    mode: "custom",
    counts: { main: 1, selling_points: 2, lifestyle: 1, other: 0 },
    listingCopy: true,
    visualQc: false,
    productCardId: "card-123",
    productCardSummary: {
      cardId: "card-123",
      name: "无线耳机",
      sellingPoints: ["主动降噪"],
      specifications: "45H",
      supplierImageCount: 0,
      version: 1,
      status: "published",
    },
  };

  store1.updateConfig(draftConfig, { suiteId: null, markDirty: true });
  assert.equal(storage.getItem(LAST_SUITE_STORAGE_KEY), null);
  assert.ok(storage.getItem(SUITE_WORKSPACE_STORAGE_KEY));

  // Simulate reload / remount with a fresh store reading the same sessionStorage.
  const store2 = createSuiteWorkspaceStore(storage);
  const restored = store2.getSnapshot();
  assert.equal(restored.activeSuiteId, null);
  assert.equal(restored.configSuiteId, null);
  assert.equal(restored.hasLocalConfigEdits, true);
  assert.equal(restored.clone, false);
  assert.equal(restored.config.sellingPoints, draftConfig.sellingPoints);
  assert.equal(restored.config.mode, "custom");
  assert.deepEqual(restored.config.counts, { main: 1, selling_points: 2, lifestyle: 1, other: 0 });
  assert.equal(restored.config.listingCopy, true);
  assert.equal(restored.config.visualQc, false);
  assert.equal(restored.config.productCardId, "card-123");
  assert.equal(restored.config.productCardSummary?.name, "无线耳机");
});

test("uploaded draft suite preserves local config edits and synchronizes LAST_SUITE_STORAGE_KEY", () => {
  const storage = createMemoryStorage();
  const store1 = createSuiteWorkspaceStore(storage);

  store1.updateConfig(
    {
      ...initialConfig,
      sellingPoints: "产品名称：手冲壶\n核心卖点：控流细嘴",
      mode: "custom",
      counts: { main: 1, selling_points: 1, lifestyle: 1, other: 0 },
    },
    { suiteId: null, markDirty: true },
  );

  // User uploads first image -> backend creates draft suite (pipeline === null).
  store1.setActiveSuite("draft-suite-01", { clone: false });
  assert.equal(storage.getItem(LAST_SUITE_STORAGE_KEY), "draft-suite-01");

  // Reload / route switch restores both suiteId and unsaved local config edits.
  const store2 = createSuiteWorkspaceStore(storage);
  const snap = store2.getSnapshot();
  assert.equal(snap.activeSuiteId, "draft-suite-01");
  assert.equal(snap.configSuiteId, "draft-suite-01");
  assert.equal(snap.hasLocalConfigEdits, true);
  assert.equal(snap.clone, false);
  assert.equal(snap.config.sellingPoints, "产品名称：手冲壶\n核心卖点：控流细嘴");
  assert.deepEqual(snap.config.counts, { main: 1, selling_points: 1, lifestyle: 1, other: 0 });
});

test("active generated batch retains clone=true and local config overrides across reload", () => {
  const storage = createMemoryStorage();
  const store1 = createSuiteWorkspaceStore(storage);

  store1.hydrateFromServer(
    "batch-suite-99",
    {
      ...initialConfig,
      platform: "amazon",
      sellingPoints: "原始卖点",
    },
    true,
  );
  assert.equal(storage.getItem(LAST_SUITE_STORAGE_KEY), "batch-suite-99");
  assert.equal(store1.getSnapshot().hasLocalConfigEdits, false);
  assert.equal(store1.getSnapshot().clone, true);

  // User tweaks sellingPoints on top of the active batch for a follow-up run.
  store1.updateConfig(
    {
      ...store1.getSnapshot().config,
      sellingPoints: "二次微调卖点",
      size: "2K",
    },
    { suiteId: "batch-suite-99", markDirty: true, clone: true },
  );

  const store2 = createSuiteWorkspaceStore(storage);
  const snap = store2.getSnapshot();
  assert.equal(snap.activeSuiteId, "batch-suite-99");
  assert.equal(snap.configSuiteId, "batch-suite-99");
  assert.equal(snap.hasLocalConfigEdits, true);
  assert.equal(snap.clone, true);
  assert.equal(snap.config.sellingPoints, "二次微调卖点");
  assert.equal(snap.config.size, "2K");
});

test("clear() resets both workspace storage and LAST_SUITE_STORAGE_KEY and memory cache", () => {
  const storage = createMemoryStorage();
  const store = createSuiteWorkspaceStore(storage);

  store.hydrateFromServer("batch-clear-1", { ...initialConfig, sellingPoints: "卖点" }, true);
  store.selection.setState({ excluded: ["photo-1"] });
  assert.equal(store.store.getState().activeSuiteId, "batch-clear-1");
  assert.deepEqual(store.selection.getState().excluded, ["photo-1"]);
  assert.equal(storage.getItem(LAST_SUITE_STORAGE_KEY), "batch-clear-1");
  assert.ok(storage.getItem(SUITE_WORKSPACE_STORAGE_KEY));

  const cleared = store.clear();
  assert.equal(cleared.activeSuiteId, null);
  assert.equal(cleared.configSuiteId, null);
  assert.equal(cleared.hasLocalConfigEdits, false);
  assert.equal(cleared.clone, false);
  assert.deepEqual(cleared.config, initialConfig);
  assert.deepEqual(store.store.getState(), cleared);
  assert.deepEqual(store.selection.getState().excluded, []);
  assert.equal(storage.getItem(LAST_SUITE_STORAGE_KEY), null);
  assert.equal(storage.getItem(SUITE_WORKSPACE_STORAGE_KEY), null);
});

test("graceful fallback on malformed JSON, external LAST_SUITE_STORAGE_KEY changes, and throwing StorageLike", () => {
  // 1. Malformed JSON falls back cleanly while still honoring LAST_SUITE_STORAGE_KEY.
  const malformedStorage = createMemoryStorage({
    [SUITE_WORKSPACE_STORAGE_KEY]: "{not-valid-json",
    [LAST_SUITE_STORAGE_KEY]: "seeded-suite-id",
  });
  const store1 = createSuiteWorkspaceStore(malformedStorage);
  assert.equal(store1.getSnapshot().activeSuiteId, "seeded-suite-id");
  assert.deepEqual(store1.getSnapshot().config, initialConfig);

  // 2. External removal of LAST_SUITE_STORAGE_KEY clears activeSuiteId on read.
  malformedStorage.removeItem(LAST_SUITE_STORAGE_KEY);
  assert.equal(store1.getSnapshot().activeSuiteId, null);

  // 3. Throwing StorageLike never throws.
  const throwingStorage: StorageLike = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {
      throw new Error("SecurityError");
    },
  };
  const safeStore = createSuiteWorkspaceStore(throwingStorage);
  assert.equal(safeStore.getSnapshot().activeSuiteId, null);
  safeStore.updateConfig({ ...initialConfig, sellingPoints: "内存降级" }, { suiteId: null, markDirty: true });
  assert.equal(safeStore.getSnapshot().config.sellingPoints, "内存降级");
  safeStore.clear();
  assert.equal(safeStore.getSnapshot().config.sellingPoints, "");
});

test("配额超限后套图仍保留本次切换的批次，其他入口写入新批次时可正常切换", () => {
  const storage = createMemoryStorage({ [LAST_SUITE_STORAGE_KEY]: "first" });
  const externalSet = storage.setItem.bind(storage);
  const store = createSuiteWorkspaceStore(storage);
  storage.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  store.setActiveSuite("second");
  assert.equal(store.getSnapshot().activeSuiteId, "second");
  assert.equal(storage.getItem(LAST_SUITE_STORAGE_KEY), "first");
  externalSet(LAST_SUITE_STORAGE_KEY, "third");
  assert.equal(store.getSnapshot().activeSuiteId, "third");
});

test("旧草稿和历史批次默认关闭视觉质检，仅恢复显式开启", () => {
  const storage = createMemoryStorage();
  createSuiteWorkspaceStore(storage).updateConfig({ ...initialConfig, visualQc: false }, { suiteId: null, markDirty: true });
  const legacy = JSON.parse(storage.getItem(SUITE_WORKSPACE_STORAGE_KEY)!);
  delete legacy.config.visualQc;
  storage.setItem(SUITE_WORKSPACE_STORAGE_KEY, JSON.stringify(legacy));
  assert.equal(createSuiteWorkspaceStore(storage).getSnapshot().config.visualQc, false);
  const run = { status: "completed" as const, currentPhase: "done", config: {}, errorCode: null, errorMessage: null };
  assert.equal(fromRun(run).visualQc, false);
  assert.equal(fromRun({ ...run, config: { visualQc: true } }).visualQc, true);
  assert.equal(fromRun({ ...run, config: { visualQc: false } }).visualQc, false);
});

test("历史批次的智能跳过类别不会带入下次生成表单", () => {
  const config = { mode: "smart" as const, excludedCategories: ["feature_benefit", "material_detail"], sellingPoints: "旅行保温杯" };
  const restored = fromRun({ status: "completed", currentPhase: "done", config, errorCode: null, errorMessage: null });
  assert.equal(Object.hasOwn(restored, "excludedCategories"), false);
  assert.equal(restored.sellingPoints, config.sellingPoints);
  assert.deepEqual(config.excludedCategories, ["feature_benefit", "material_detail"]);
});
