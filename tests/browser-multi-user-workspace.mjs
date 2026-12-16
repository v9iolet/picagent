import { watchDesktop } from "./product-viewport.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { MemoryModelSettingsRepository, ModelSettings } from "@picagent/core/model-settings";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPlanRepository } from "@picagent/core/repositories/memory-plan-repository";
import { MemoryPlatformRepository } from "@picagent/core/repositories/memory-platform-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { fixture } from "./offline-auth-browser-fixture.mjs";
import { productName, startGateway } from "./offline-workspace-gateway.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.locator('[name="' + name + '"]');
const email = user => user + "@example.test";
const password = "fixture-password";

async function configureChannel(page, gateway) {
  await button(page, "新增渠道").click();
  await page.getByLabel("渠道名称").fill("A 专属");
  await page.getByLabel("接口地址").fill(gateway.url);
  await page.getByLabel("API Key").fill("user-a-test-key");
  for (const label of ["文本", "生图"]) {
    await button(page, "添加模型").click();
    await page.getByLabel("模型 ID").fill("local-model");
    await button(page, "添加").click();
    await button(page, "确定").click();
    assert.ok(await page.getByRole("radio", { name: label, checked: true }).isChecked());
  }
  await button(page, "保存渠道").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: "偏好设置" }).click();
  for (const capability of ["生图", "文本"]) {
    await page.getByLabel("默认" + capability + "模型", { exact: true }).click();
    await page.getByRole("option", { name: "A 专属 · local-model", exact: true }).click();
  }
  await button(page, "保存偏好").click();
  await page.getByRole("status").filter({ hasText: "偏好设置已保存" }).waitFor();
}

async function createAdminAssets(admin, url) {
  const post = async (path, options) => {
    const response = await admin.request.post(new URL(path, url).href, options);
    assert.equal(response.status(), 201, await response.text());
    return (await response.json()).data;
  };
  await post("/api/product-cards", { data: { name: "管理员商品", sellingPoints: ["轻便"], specifications: "小号",
    materialsCraft: "木质", audienceScenarios: "家用", packageContents: "本体" } });
  const suite = await post("/api/suites", { data: { name: "管理员素材" } });
  const image = await post("/api/suites/" + suite.id + "/input-images", { multipart: {
    file: { name: "sample.jpg", mimeType: "image/jpeg", buffer: await readFile("apps/web/public/assets/gan65-product.jpg") },
  } });
  await post("/api/library/reverse-reference-assets", { data: {
    suiteId: suite.id, title: "管理员参考图", objectKey: image.originalObjectKey, mimeType: image.mimeType, promptSnapshot: { prompt: "棚拍" },
  } });
}

test("访客注册后配置个人渠道出图，换号隔离工作区，管理员在独立会话即时停用账号", async t => {
  const gateway = await startGateway(t);
  const prompts = new MemoryPromptRepository();
  for (const name of ["general-base-refine", "general-structure-plan-groups", "general-category-prompt-groups", "product-onboarding"]) {
    const path = "prompt/normalized/" + name + ".md";
    const [version] = await prompts.importRecords([parseNormalizedPromptMarkdown(await readFile(path, "utf8"), path)]);
    await prompts.publishVersion(version.templateVersionId);
  }
  const { page, url, mail, captchaCode, calls } = await fixture(t, {
    modelSettings: new ModelSettings(new MemoryModelSettingsRepository()),
    platformRepository: new MemoryPlatformRepository([{ code: "amazon", name: "Amazon", marketScope: "overseas", mainImageBackground: "pure_white_required", galleryStrategy: "展示细节", textStrategy: "简洁", modelStrategy: "棚拍" }]),
    promptRepository: prompts, libraryRepository: new MemoryLibraryRepository(),
    taskRepository: new MemoryTaskRepository(), planRepository: new MemoryPlanRepository(),
  }, "node_modules/.vite-multi-user-workspace");
  const goto = (path, target = page) => target.goto(new URL(path, url).href);
  const errors = [];
  const watchErrors = target => target.on("pageerror", err => errors.push(err.message));
  watchErrors(page);
  page.context().on("page", watchErrors);
  function assertNoGeneration() {
    assert.deepEqual(calls.filter(call => call.method !== "GET" && !call.path.startsWith("/api/auth/")), []);
    assert.deepEqual(gateway.calls, []);
  }
  async function verifyOtp(scope, purpose, address) {
    await button(scope, "获取邮箱验证码").click();
    const challenge = page.getByRole("dialog", { name: "验证后发送邮箱验证码" });
    await challenge.getByAltText("图形验证码").waitFor();
    await field(challenge, "captchaCode").fill(captchaCode);
    await button(challenge, "确认发送").click();
    await scope.getByRole("button", { name: /秒后重新获取/ }).waitFor();
    const otp = mail.get(purpose + address);
    assert.match(otp, /^\d{6}$/);
    await field(scope, "emailCode").fill(otp);
  }
  async function register(user) {
    await field(page, "email").fill(email(user));
    await field(page, "username").fill(user);
    await field(page, "password").fill(password);
    await field(page, "confirmPassword").fill(password);
    await verifyOtp(page, "register", email(user));
    await button(page, "注册账号").click();
    await button(page, user).waitFor();
  }
  async function login(target, user, secret) {
    await target.getByAltText("图形验证码").waitFor();
    await field(target, "username").fill(user);
    await field(target, "password").fill(secret);
    await field(target, "captchaCode").fill(captchaCode);
    await button(target, "登录工作台").click();
  }
  async function logout(user) {
    await button(page, user).click();
    await page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
    await page.getByText("预览模式", { exact: true }).waitFor();
  }
  const suite = "/create/suite";
  const image = page.getByAltText("gan65-product.jpg", { exact: true });
  const brief = page.getByLabel("商品卖点与生成要求");
  const generate = page.getByRole("button", { name: /^一键生成套图/ });
  const standardNav = ["首页", "创建", "商品库", "图片库", "配置"];
  for (const path of ["/products", "/assets", "/settings"]) {
    await goto(path);
    const loginLink = page.locator(".guest-preview-page").getByRole("link", { name: "前往登录" });
    await loginLink.waitFor();
    assert.equal(await loginLink.getAttribute("href"), "/login?next=" + encodeURIComponent(path));
    assert.deepEqual(await page.locator("[aria-label=主导航] a").allInnerTexts(), standardNav);
  }
  const guestHome = watchDesktop(page);
  const drafts = [
    ["/", "新品商品信息输入", "选择供应商参考图"],
    ["/create/aplus", "商品卖点与生成要求", "上传商品原图"],
    ["/create/replica", "统一复刻要求", "上传参考图"],
    ["/create/viral-video", /商品卖点 & 视频要求/, "上传商品原图"],
  ];
  for (const [path, label, upload] of drafts) {
    await goto(path);
    if (path === "/create/viral-video") await button(page, "陈默").waitFor();
    await page.getByLabel(label).fill("注册前草稿 " + path);
    await page.getByLabel(upload, { exact: true }).setInputFiles("apps/web/public/assets/gan65-product.jpg");
    await image.waitFor();
    await page.reload();
    await image.waitFor();
    assert.equal(await page.getByLabel(label).inputValue(), "注册前草稿 " + path);
    if (path === "/") {
      await guestHome.check("guest", page.getByLabel(label), image, button(page, "开始建档"), button(page, "添加附件"));
      guestHome.stop();
    }
  }
  await goto(suite);
  await page.getByText("预览模式", { exact: true }).waitFor();
  await page.getByRole("combobox", { name: "平台", exact: true }).click();
  await page.getByRole("option", { name: "Amazon", exact: true }).click();
  const input = "1. 产品名称：随行杯\n2. 核心卖点：轻便保温，适合办公室使用";
  await brief.fill(input);
  await page.getByLabel("上传商品原图").setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await image.waitFor();
  await page.reload();
  await image.waitFor();
  assert.equal(await brief.inputValue(), input);
  await generate.click();
  await page.waitForURL(new URL("/login?next=%2Fcreate%2Fsuite&reason=action", url).href);
  await page.getByText(/当前已填写的配置与所选图片已保留/).waitFor();
  await page.getByAltText("图形验证码").waitFor();
  const publicReads = new Set(["/api/auth/session", "/api/auth/captcha", "/api/platforms", "/api/viral-video/creators"]);
  for (const call of calls) {
    assert.notEqual(call.status, 401, call.path);
    assert.equal(call.method, "GET", call.path);
    assert.ok(publicReads.has(call.path), call.path);
    if (call.path === "/api/viral-video/creators") assert.equal(new URLSearchParams(call.query).get("scope"), "system");
  }
  await page.getByRole("link", { name: /立即注册/ }).click();
  await register("user_a");
  assert.equal(new URL(page.url()).pathname, suite);
  await image.waitFor();
  assert.equal(await brief.inputValue(), input);
  assertNoGeneration();
  assert.deepEqual(await page.locator("[aria-label=主导航] a").allInnerTexts(), standardNav);
  for (const [path, label] of drafts) {
    await goto(path);
    await image.waitFor();
    assert.equal(await page.getByLabel(label).inputValue(), "注册前草稿 " + path);
  }
  await goto(suite);
  await image.waitFor();
  const missingModels = page.getByRole("status").filter({ hasText: "尚未配置默认" });
  await missingModels.waitFor();
  const notice = page.getByRole("alert").filter({ hasText: "请先配置默认文本与生图模型" });
  assert.equal(await notice.count(), 0);
  await generate.click();
  await notice.waitFor();
  assertNoGeneration();
  const [settings] = await Promise.all([page.waitForEvent("popup"), notice.getByRole("link").click()]);
  await configureChannel(settings, gateway);
  await settings.close();
  await goto(suite);
  await image.waitFor();
  await missingModels.waitFor({ state: "hidden" });
  await generate.click();
  await page.getByRole("region", { name: "生成批次" }).locator('[data-status="completed"]').waitFor({ timeout: 20000 });
  const batchPath = new URL(page.url()).pathname;
  assert.match(batchPath, /^\/create\/suite\/.+/);
  const resultImage = page.locator("[data-result-card] img").first();
  await resultImage.waitFor();
  await resultImage.evaluate(img => img.decode());
  assert.ok(gateway.calls.includes("/v1/images/edits"));
  const home = watchDesktop(page);
  await goto("/");
  await home.check("signed-in", page.getByLabel("新品商品信息输入"), image, button(page, "开始建档"));
  await page.getByLabel("新品商品信息输入").fill("随行杯 A，500ml 不锈钢保温杯，适合通勤，包装内一只杯子。");
  await button(page, "开始建档").click();
  await home.check("conversation", page.getByLabel("补充商品信息输入框"), button(page, "保存到商品库"),
    page.getByLabel("商品名称", { exact: true }), button(page, "添加附件"));
  await button(page, "保存到商品库").click();
  await page.getByText("商品信息卡「" + productName + "」已保存到商品库").waitFor();
  home.stop();
  await goto("/assets");
  await page.getByRole("article").first().waitFor();
  await goto("/create/replica");
  const draft = page.getByLabel("统一复刻要求");
  await draft.fill("A 的私有草稿");
  await logout("user_a");
  assert.equal(new URL(page.url()).pathname, "/create/replica");
  await goto("/register");
  await register("user_b");
  await page.getByText(/暂无已入库商品卡/).waitFor();
  await goto("/products");
  await page.getByText("暂无商品信息卡").waitFor();
  await goto("/assets");
  await page.getByText("没有匹配的图片资产").waitFor();
  await goto("/settings");
  await page.getByText(/暂无渠道。/).waitFor();
  for (const [path, label] of drafts) {
    await goto(path);
    assert.equal(await page.getByLabel(label).inputValue(), "");
    assert.equal(await image.count(), 0);
  }
  await goto(suite);
  assert.equal(await brief.inputValue(), "");
  assert.equal(await image.count(), 0);
  await button(page, "生成记录").click();
  await page.getByText("暂无生成记录").waitFor();
  const denied = page.waitForResponse(r => r.url().includes(batchPath.split("/").pop()) && r.status() === 404);
  await goto(batchPath);
  await denied;
  for (const path of ["/templates", "/admin/users"]) {
    await goto(path);
    await page.getByRole("heading", { name: /403.*无权访问/ }).waitFor();
  }
  await logout("user_b");
  await goto("/login");
  await login(page, "user_a", password);
  await button(page, "user_a").waitFor();
  await goto("/create/replica");
  assert.equal(await draft.inputValue(), "A 的私有草稿");
  await button(page, "user_a").click();
  await page.getByRole("menuitem", { name: "修改密码", exact: true }).click();
  const change = page.getByRole("dialog");
  await field(change, "currentPassword").fill(password);
  await verifyOtp(change, "change_password", email("user_a"));
  await field(change, "password").fill("changed-secret");
  await field(change, "confirmPassword").fill("changed-secret");
  await button(change, "修改密码").click();
  await change.waitFor({ state: "hidden" });
  await logout("user_a");
  await goto("/login");
  await login(page, "user_a", password);
  await page.getByRole("alert").filter({ hasText: "账号或密码错误" }).waitFor();
  await goto("/login");
  await login(page, "user_a", "changed-secret");
  await button(page, "user_a").waitFor();
  await logout("user_a");
  await goto("/forgot-password");
  await field(page, "email").fill(email("user_a"));
  await verifyOtp(page, "reset_password", email("user_a"));
  await field(page, "password").fill("recovered-secret");
  await field(page, "confirmPassword").fill("recovered-secret");
  await button(page, "重置密码").click();
  await login(page, email("user_a"), "recovered-secret");
  await button(page, "user_a").waitFor();
  await goto(suite);

  const adminContext = await page.context().browser().newContext();
  t.after(() => adminContext.close());
  adminContext.on("page", watchErrors);
  const admin = await adminContext.newPage();
  await goto("/login", admin);
  await login(admin, "admin", "woshisheng_666");
  await button(admin, "admin").waitFor();
  assert.deepEqual(await admin.locator("[aria-label=主导航] a").allInnerTexts(), ["首页", "创建", "商品库", "图片库", "模板库", "配置", "用户"]);
  await createAdminAssets(admin, url);
  await goto("/products", admin);
  await admin.locator("[data-product-card-id]").filter({ hasText: "管理员商品" }).waitFor();
  assert.equal(await admin.locator("[data-product-card-id]").count(), 1);
  await goto("/assets", admin);
  await admin.getByLabel("全部状态").check();
  await admin.getByLabel("选择 管理员参考图").waitFor();
  assert.equal(await admin.getByRole("article").count(), 1);
  await goto("/admin/users", admin);
  const self = admin.getByRole("row").filter({ hasText: "@admin" });
  for (const action of ["禁用", "强制下线", "删除"]) assert.ok(await button(self, action).isDisabled());
  const row = admin.getByRole("row").filter({ hasText: "@user_a" });
  await row.getByText("商品卡 1 · 批次 1").waitFor();
  const dialog = admin.getByRole("dialog");
  const confirmation = admin.getByRole("alertdialog");
  await button(row, "禁用").click();
  await button(confirmation, "确认禁用").click();
  await button(row, "启用").waitFor();
  const kicked = page.waitForResponse(r => r.url().includes("/api/suites/feed") && r.status() === 401);
  await button(page, "生成记录").click();
  await kicked;
  await page.waitForURL(/\/login\?next=/);
  await login(page, email("user_a"), "recovered-secret");
  await page.getByRole("alert").filter({ hasText: /已被管理员禁用/ }).waitFor();
  await button(row, "启用").click();
  await button(confirmation, "确认启用").click();
  await button(row, "重置密码").click();
  await button(dialog, "确认重置密码").click();
  assert.match(await dialog.locator("output").innerText(), /^[a-zA-Z0-9]{12}$/);
  await button(dialog, "完成").click();
  await button(row, "删除").click();
  await confirmation.getByLabel("输入用户名确认删除").fill("user_a");
  await button(confirmation, "确认删除").click();
  await button(admin, "已删除归档").click();
  await row.getByText("已删除", { exact: true }).waitFor();
  for (const [username, address, expected] of [
    ["user_a", email("another"), "USERNAME_ALREADY_IN_USE"],
    ["another", email("user_a"), "EMAIL_ALREADY_IN_USE"],
  ]) {
    const response = await page.request.post(new URL("/api/auth/register", url).href, { data: { username, email: address, password } });
    assert.equal(response.status(), 409);
    assert.equal((await response.json()).error.code, expected);
  }
  assert.deepEqual(errors, []);
});
