import assert from "node:assert/strict";
import test from "node:test";
import { loginSchema, registerSchema } from "@picagent/shared/auth-schemas";
import { ApiHttpError } from "@picagent/web/api/http.ts";
import { createAppConfig } from "@picagent/web/context/app-config-cache.ts";
import { draftScope } from "@picagent/web/lib/draft-scope.ts";
import { formResolver } from "@picagent/web/lib/form.ts";
import { createQueryClient, queryKeys, switchQueryScope } from "@picagent/web/lib/query.ts";
import { createDraftStores, createWorkbenchStore } from "@picagent/web/lib/workbench-store.ts";
import { createFakeAsyncIndexedDb } from "./draft-storage-fixture";

test("访客仅加载平台，主动刷新也不会请求个人模型配置", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json({ data: [] });
  });
  const client = createQueryClient();
  const scope = draftScope({ authEnabled: true, authenticated: false, user: { id: "stale" } });
  assert.equal(scope, "guest");
  const guest = createAppConfig(client, scope);
  await Promise.all([guest.platforms.load(), guest.modelSettings.load(), guest.refreshModelSettings()]);
  assert.deepEqual(calls, ["/api/platforms"]);
  assert.deepEqual(guest.platforms.getSnapshot().data, []);
  assert.equal(guest.modelSettings.getSnapshot().data, null);
  switchQueryScope(client, "guest", "user:a");
  await createAppConfig(client, "user:a").modelSettings.load();
  assert.deepEqual(calls, ["/api/platforms", "/api/model-settings"]);
});

test("分区键不共享用户数据，换号和登出清空查询及变更缓存，旧请求不能回填", async t => {
  const client = createQueryClient();
  const a = queryKeys.modelSettings("user:a");
  const b = queryKeys.modelSettings("user:b");
  const guest = queryKeys.modelSettings("guest");
  client.setQueryData(a, "A");
  client.setQueryData(b, "B");
  assert.equal(client.getQueryData(a), "A");
  assert.equal(client.getQueryData(guest), undefined);
  switchQueryScope(client, "user:a", "user:a");
  assert.equal(client.getQueryData(a), "A");

  const response = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => response.promise);
  const old = createAppConfig(client, "user:a");
  const pending = old.refreshModelSettings();
  client.getMutationCache().build(client, { mutationKey: ["save"] });
  switchQueryScope(client, "user:a", "user:b");
  response.resolve(Response.json({ data: { user: "A" } }));
  await pending;
  await old.refreshModelSettings({ channels: [], preferences: { image: null, vision: null, video: null } });
  assert.equal(client.getQueryCache().getAll().length, 0);
  assert.equal(client.getMutationCache().getAll().length, 0);
  client.setQueryData(b, "B");
  switchQueryScope(client, "user:b", "guest");
  assert.equal(client.getQueryData(b), undefined);
});

test("Query 遇到 4xx 直接返回失败", async () => {
  let calls = 0;
  await assert.rejects(createQueryClient().fetchQuery({
    queryKey: ["denied"], retryDelay: 0,
    queryFn: async () => { calls++; throw new ApiHttpError("无权限", 403); },
  }), ApiHttpError);
  assert.equal(calls, 1);
});

test("同一账号重新登录后，旧会话迟到的偏好保存响应不能覆盖当前配置", async () => {
  const client = createQueryClient();
  const old = createAppConfig(client, "user:a");
  switchQueryScope(client, "user:a", "guest");
  switchQueryScope(client, "guest", "user:a");
  const current = createAppConfig(client, "user:a");
  const latest = { channels: [], preferences: { image: null, vision: null, video: null } };
  await current.refreshModelSettings(latest);
  await old.refreshModelSettings({
    ...latest, preferences: { ...latest.preferences, image: { channelId: "old", modelId: "image" } },
  });
  assert.deepEqual(current.modelSettings.getSnapshot().data, latest);
});

test("工作台分区独立，切页复用同一份 Zustand 状态，重置后不再复用", () => {
  const guest = createDraftStores("guest");
  const user = createDraftStores("user:a");
  const canvas = (session: typeof user) => session.getOrCreate("canvas", () =>
    createWorkbenchStore(session.scope, "canvas", () => ({ selected: "" })));
  canvas(guest).setState({ selected: "guest-asset" });
  assert.equal(canvas(guest).getState().selected, "guest-asset");
  assert.equal(canvas(user).getState().selected, "");
  canvas(user).setState({ selected: "my-asset" });
  guest.reset();
  assert.equal(canvas(guest).getState().selected, "");
  assert.equal(canvas(user).getState().selected, "my-asset");
});

test("草稿元数据沿用可认领键，附件只进分区 IndexedDB，重置不波及其他账号", async t => {
  const data = new Map<string, string>();
  const idb = createFakeAsyncIndexedDb(Promise.resolve());
  const mocks = {
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    },
    indexedDB: idb.factory,
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : Reflect.deleteProperty(globalThis, key));
  }
  const create = (scope: "guest" | "user:a" | "user:b") =>
    createWorkbenchStore(scope, "suite-studio", () => ({ title: "" }), {
      key: "draft-v1",
      decode: value => value && typeof value === "object" && "title" in value && typeof value.title === "string"
        ? { title: value.title } : null,
    });
  const guest = create("guest");
  const user = create("user:a");
  const file = new Blob(["image"]);
  assert.ok(await guest.draft!.attachments.putBlob("cover", file));
  assert.equal(await user.draft!.attachments.getBlob("cover"), null);
  assert.equal(await (await guest.draft!.attachments.getBlob("cover"))?.text(), "image");
  guest.setState({ title: "访客" });
  user.setState({ title: "我的" });
  assert.ok(guest.save());
  assert.ok(user.save());
  assert.deepEqual([...data.keys()], ["picagent:suite-studio:draft-v1:guest", "picagent:suite-studio:draft-v1:user:a"]);
  assert.equal(guest.draft!.write({ title: "data:image/png;base64,AAAA" }), false);
  assert.equal(guest.draft!.write({ title: "图", ...{ file } }), false);
  assert.equal(create("guest").getState().title, "访客");
  assert.equal(create("user:b").getState().title, "");
  assert.ok(user.reset());
  assert.equal(create("user:a").getState().title, "");
  assert.equal(create("guest").getState().title, "访客");
});

const resolverOptions = { fields: {}, shouldUseNativeValidation: false };

test("RHF 将登录校验与验证码错误映射到准确字段", async () => {
  const result = await formResolver(loginSchema)(
    { password: "", captchaId: "", captchaCode: "" }, undefined, resolverOptions);
  assert.equal(result.errors.identifier?.message, "请输入账号、密码和验证码");
  assert.equal(result.errors.password?.message, "请输入账号、密码和验证码");
  assert.equal(result.errors.captchaCode?.message, "请输入图形验证码");
});

test("RHF 使用共享注册规则的中文提示，并保留 Zod 的规范化结果", async () => {
  const resolve = formResolver(registerSchema);
  const { errors } = await resolve({ email: "bad", username: "!", password: "123", emailCode: "42" }, undefined, resolverOptions);
  assert.equal(errors.email?.message, "请输入有效的邮箱地址");
  assert.match(errors.username?.message ?? "", /用户名须为/);
  assert.equal(errors.password?.message, "密码长度须为 8 到 128 个字符");
  assert.equal(errors.emailCode?.message, "邮箱验证码错误或已使用");
  const input = { email: " HELLO@EXAMPLE.TEST ", username: " user ", password: "abcdefgh", emailCode: "123456" };
  const result = await resolve(input, undefined, resolverOptions);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.values, { ...input, email: "hello@example.test", username: "user" });
});
