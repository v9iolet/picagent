import { fixture } from "./offline-auth-browser-fixture.mjs";
import { runWithOwnerUserId } from "@picagent/core/auth/request-actor";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { emptyProductCardFields } from "@picagent/shared/product-card";
import { MemoryPlatformRepository } from "@picagent/core/repositories/memory-platform-repository";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { createRoleSessions } from "./role-sessions-fixture.js";
import { MemoryModelSettingsRepository, ModelSettings } from "@picagent/core/model-settings";
import assert from "node:assert/strict";
import test from "node:test";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { sanitizeNextPath } from "@picagent/web/context/AuthContext.tsx";

test("登录回跳只接受站内路径，保留业务页的查询参数和锚点", () => {
  for (const path of [null, "", "assets", "https://example.org", "//example.org", "/\\example.org",
    "/register-now", "/forgot-password/again", "/assets/../register", "/a//b", "/a\u0000b", "/login", "/login/", "/login/again", "/login?next=/", "/login#top", "/assets/../login"]) {
    assert.equal(sanitizeNextPath(path), "/");
  }
  assert.equal(sanitizeNextPath("/assets?q=studio#first"), "/assets?q=studio#first");
});

test("兼容路由替换当前历史项，保留查询与锚点，异常参数与未知地址安全回落", async t => {
  const { reader, service } = await createRoleSessions();
  const { page, url } = await fixture(t, { authService: service });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const goto = path => page.goto(new URL(path, url).href);
  const nav = page.getByRole("complementary", { name: "主导航" });
  const historyLength = () => page.evaluate(() => history.length);

  for (const deep of ["/?session=123#photo", "/products?selected=42&from=old#detail", "/style-library?tab=templates&from=old#edit"]) {
    await goto(deep);
    await page.waitForURL(new URL("/login?next=" + encodeURIComponent(deep), url).href);
    await page.getByRole("heading", { name: "登录工作台" }).waitFor();
  }
  const [name, value] = reader.cookie.split("=");
  await page.context().addCookies([{ name, value, url }]);
  await page.reload();
  await page.getByRole("heading", { name: /403.*无权访问/ }).waitFor();
  await nav.waitFor();
  assert.equal(page.url(), new URL("/templates?from=old#edit", url).href);
  await page.getByRole("button", { name: "返回首页" }).click();
  await page.waitForURL(url);

  for (const [legacy, canonical] of [
    ["/suites/new", "/create/suite"],
    ["/suites/old", "/create/suite/old"],
    ["/suites/old/board", "/create/canvas/old"],
    ["/create/listing-copy", "/create/suite"],
    ["/create/listing-copy/old", "/create/suite"],
    ["/reverse", "/create/replica"],
  ]) {
    const length = await historyLength();
    const suffix = "?view=gallery&from=old&from=bookmark#detail";
    await goto(legacy + suffix);
    await page.waitForURL(new URL(canonical + suffix, url).href);
    await nav.waitFor();
    assert.equal(await historyLength(), length + 1, legacy);
  }

  for (const [path, target] of [
    ["/login?next=%2F%2Fevil.test", "/"],
    ["/register?next=%2F%256cogin", "/"],
    ["/forgot-password?next=%2Fsettings%2Fpreferences%23model", "/settings/preferences#model"],
    ["/does-not-exist", "/"],
    ["/login?next=%2Fcreate%2Fsuite%2F%25E0%25A4", "/"],
    ["/products?selected=first&selected=second", "/products"],
    ["/create/canvas?view=%7B%7D", "/create/canvas"],
    ["/style-library?tab=unknown", "/style-library"],
    ["/?session=%E0%A4", "/"],
  ]) {
    await goto(path);
    await page.waitForURL(new URL(target, url).href);
    await nav.waitFor();
  }
  // Vite rejects malformed path escapes before serving the SPA. Simulate a
  // host that serves index.html for every path to exercise client fallback.
  const malformedPath = "/create/suite/%E0%A4";
  await page.route(new URL(malformedPath, url).href, route => route.continue({ url }));
  await goto(malformedPath);
  await page.getByLabel("新品商品信息输入").waitFor();
  await nav.waitFor();
  assert.deepEqual(errors, []);
});

test("管理员登录、一次性验证码、刷新保持会话、撤销和退出登录", async t => {
  const { page, url, calls, authService, captchaCode, advance } = await fixture(t);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const suitePath = "/create/suite";
  const loginUrl = new URL("/login?next=%2Fcreate%2Fsuite", url).href;
  const suiteUrl = new URL(suitePath, url).href;
  const username = page.getByRole("textbox", { name: "用户名或邮箱", exact: true });
  const password = page.locator('[name="password"]');
  const captcha = page.locator('[name="captchaCode"]');
  const image = page.getByRole("img", { name: "图形验证码" });
  const submit = page.getByRole("button", { name: "登录工作台" });
  const logout = page.getByRole("menuitem", { name: "退出登录" });
  async function waitForImage(previous = "") {
    await page.waitForFunction(src => {
      const image = document.querySelector('img[alt="图形验证码"]');
      return image?.naturalWidth > 0 && image.src !== src;
    }, previous);
    assert.equal(await captcha.inputValue(), "");
  }
  async function failedLogin(input, expectedError) {
    const previous = await image.getAttribute("src");
    await captcha.fill(input);
    await submit.click();
    await page.getByRole("alert").filter({ hasText: expectedError }).waitFor();
    await waitForImage(previous);
    assert.equal(page.url(), loginUrl);
  }
  async function cookieHeader() {
    const cookie = (await page.context().cookies()).find(c => c.name === "picagent_session");
    assert.ok(cookie?.httpOnly);
    return { cookie: cookie.name + "=" + cookie.value };
  }

  // An unavailable session endpoint must leave the protected page unmounted.
  await page.clock.install();
  await page.route("**/api/auth/session", route => route.abort());
  await page.goto(loginUrl);
  await page.getByRole("alert").filter({ hasText: "无法验证登录状态" }).waitFor();
  assert.equal(await page.locator("[aria-label=主导航]").count(), 0);
  assert.equal(calls.length, 0);
  await page.unroute("**/api/auth/session");
  await page.getByRole("button", { name: "重新验证" }).click();
  await page.waitForURL(loginUrl);
  await waitForImage();
  assert.equal(await page.title(), "登录工作台 · PicAgent");
  assert.ok(await page.locator('img[src="/logo.svg"]').evaluate(img => img.complete && img.naturalWidth > 0));
  assert.match(await image.getAttribute("src"), /^data:image\/svg\+xml/);
  await page.getByRole("link", { name: "忘记密码？" }).waitFor();
  assert.ok(calls.every(call => call.path.startsWith("/api/auth/")));
  assert.equal(await username.evaluate(input => input === document.activeElement), true);
  await page.setViewportSize({ width: 320, height: 640 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const name of ["点击图片刷新验证码", "刷新验证码"]) {
    const previous = await image.getAttribute("src");
    await page.getByRole("button", { name, exact: true }).click();
    await waitForImage(previous);
  }
  await username.fill("admin");
  await password.fill("woshisheng_666");
  await page.getByRole("button", { name: "显示密码", pressed: false }).click();
  assert.equal(await password.getAttribute("type"), "text");
  await page.getByRole("button", { name: "隐藏密码", pressed: true }).click();
  await failedLogin("XXXX", "验证码错误，请重新输入");
  await page.clock.fastForward(181000);
  advance(181000);
  assert.equal(await submit.isDisabled(), false);
  await failedLogin(captchaCode, "验证码已过期，请刷新后重试");
  await password.fill("wrong");
  await failedLogin(captchaCode, "账号或密码错误");
  assert.equal(await page.getByText("登录状态已失效，请重新登录").count(), 0);
  await password.fill("woshisheng_666");
  await captcha.fill(captchaCode);
  await captcha.press("Enter");
  await page.waitForURL(suiteUrl);
  await page.locator("header:has([aria-label=面包屑])").getByText("admin", { exact: true }).waitFor();
  assert.deepEqual(await page.locator("[aria-label=主导航] a").allInnerTexts(), ["首页", "创建", "商品库", "图片库", "模板库", "配置", "用户"]);
  await page.reload();
  await page.getByRole("button", { name: "admin", exact: true }).waitFor();
  assert.equal(page.url(), suiteUrl);

  // Use the same session cookie for business JSON, multipart XHR and the stored image.
  const suiteId = await page.evaluate(async () => {
    const { suiteApi } = await import("/src/api/suites.ts");
    const suite = await suiteApi.create("鉴权测试商品");
    const photo = await fetch("/assets/gan65-product.jpg").then(r => r.blob());
    const uploaded = await suiteApi.upload(suite.id, new File([photo], "product.jpg", { type: photo.type }), 1);
    const original = await fetch("/api/suites/" + suite.id + "/input-images/" + uploaded.id + "/original");
    if (original.status !== 200 || !(await original.blob()).size) throw new Error("无法读取上传的原图");
    return suite.id;
  });
  assert.ok(calls.some(call => call.path === "/api/suites/" + suiteId + "/input-images" && call.status === 201));
  assert.equal((await page.request.get(new URL("/api/suites", url).href)).status(), 200);

  const uploadTab = await page.context().newPage();
  uploadTab.on("pageerror", error => errors.push(error.message));
  await uploadTab.goto(new URL("/login?next=%2Fcreate%2Fsuite", url).href);
  await uploadTab.waitForURL(suiteUrl);
  await uploadTab.getByRole("button", { name: "admin", exact: true }).waitFor();
  await authService.logout(await cookieHeader());
  const uploadStatus = await uploadTab.evaluate(async id => {
    const { suiteApi } = await import("/src/api/suites.ts");
    try {
      await suiteApi.upload(id, new File([""], "product.jpg", { type: "image/jpeg" }), 1);
    } catch (error) { return error.status; }
  }, suiteId);
  assert.equal(uploadStatus, 401);
  await uploadTab.waitForURL(loginUrl);
  await uploadTab.getByText("登录状态已失效，请重新登录").waitFor();
  await uploadTab.getByRole("link", { name: /立即注册/ }).click();
  await uploadTab.getByRole("link", { name: "返回登录" }).click();
  assert.equal(await uploadTab.getByText("登录状态已失效，请重新登录").count(), 0);
  await uploadTab.close();
  const unauthorized = page.waitForResponse(r => r.url().includes("/api/product-cards") && r.status() === 401);
  await page.getByRole("link", { name: "商品库" }).click();
  await unauthorized;
  await page.waitForURL(new URL("/login?next=%2Fproducts", url).href);
  await page.getByRole("status").filter({ hasText: "登录状态已失效，请重新登录" }).waitFor();
  await waitForImage();
  await username.fill("admin");
  await password.fill("woshisheng_666");
  await captcha.fill(captchaCode);
  await submit.click();
  await page.waitForURL(new URL("/products", url).href);
  const oldCookie = await cookieHeader();
  await page.getByRole("button", { name: "admin", exact: true }).click();
  const businessRequest = page.waitForRequest("**/api/suites");
  let releaseBusiness;
  const businessGate = new Promise(resolve => { releaseBusiness = resolve; });
  await page.route("**/api/suites", async route => {
    await businessGate;
    await route.fulfill({ status: 401, json: {} });
  });
  const lateResponse = page.evaluate(async () => {
    const { fetchApiResponse } = await import("/src/api/http.ts");
    return (await fetchApiResponse("/api/suites")).status;
  });
  await businessRequest;
  let finishLogout;
  const logoutGate = new Promise(resolve => { finishLogout = resolve; });
  await page.route("**/api/auth/logout", async route => {
    await logoutGate;
    await route.continue();
  });
  await Promise.all([page.waitForRequest("**/api/auth/logout"), logout.click()]);
  releaseBusiness();
  try {
    assert.equal(await lateResponse, 401);
    assert.equal(page.url(), new URL("/products", url).href);
  } finally {
    finishLogout();
  }
  await page.getByText("预览模式", { exact: true }).waitFor();
  assert.equal(page.url(), new URL("/products", url).href);
  assert.equal(await page.getByText("登录状态已失效，请重新登录").count(), 0);
  assert.equal((await page.context().cookies()).some(c => c.name === "picagent_session"), false);
  const replay = await page.request.get(new URL("/api/suites", url).href, { headers: oldCookie });
  assert.equal(replay.status(), 401);
  assert.deepEqual(errors, []);
});

test("退出失败后仍处理会话撤销，生成记录的 401 会跳回登录页", async t => {
  const { page, url, authService, captchaCode } = await fixture(t);
  const captcha = await page.request.get(new URL("/api/auth/captcha", url).href);
  const { data: { captchaId } } = await captcha.json();
  const login = await page.request.post(new URL("/api/auth/login", url).href, {
    data: { username: "admin", password: "woshisheng_666", captchaId, captchaCode },
  });
  assert.equal(login.status(), 200);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(new URL("/create/suite", url).href);
  const openHistory = page.getByRole("button", { name: "生成记录", exact: true });
  await openHistory.click();
  const drawer = page.getByRole("dialog", { name: "生成记录" });
  await drawer.getByText("暂无生成记录", { exact: true }).waitFor();
  await drawer.getByRole("button", { name: "关闭", exact: true }).click();

  await page.route("**/api/auth/logout", route => route.fulfill({ status: 503, json: {} }));
  await page.getByRole("button", { name: "admin", exact: true }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page.getByText("退出登录失败，请重试").waitFor();
  await page.keyboard.press("Escape");

  const cookie = (await page.context().cookies()).find(c => c.name === "picagent_session");
  await authService.logout({ cookie: cookie.name + "=" + cookie.value });
  const [feed] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === "/api/suites/feed"),
    openHistory.click(),
  ]);
  assert.equal(feed.status(), 401);
  await page.waitForURL(new URL("/login?next=%2Fcreate%2Fsuite", url).href);
  await page.getByRole("status").filter({ hasText: "登录状态已失效，请重新登录" }).waitFor();
  assert.deepEqual(errors, []);
});

test("普通用户从首页草稿打开个人模型配置，返回后保留输入并刷新缺失能力", async t => {
  const { reader, service } = await createRoleSessions();
  const { page, url } = await fixture(t, { authService: service, modelSettings: new ModelSettings(new MemoryModelSettingsRepository()) });
  const [name, value] = reader.cookie.split("=");
  await page.context().addCookies([{ name, value, url }]);
  await page.goto(url);
  const draft = page.getByPlaceholder(/^输入商品名称/);
  await draft.fill("水杯草稿");
  const notice = page.getByRole("status").filter({ hasText: "尚未配置默认视觉模型" });
  const [settings] = await Promise.all([page.waitForEvent("popup"), notice.getByRole("link").click()]);
  await settings.waitForURL(new URL("/settings", url).href);
  const base = new URL("/api/model-settings/", url);
  const saved = await settings.request.post(new URL("channels", base).href, { data: {
    name: "测试", protocol: "openai-compatible", baseUrl: "https://1.1.1.1", apiKey: "fixture",
    models: [{ id: "vision", capabilities: ["vision"] }],
  } });
  assert.equal(saved.status(), 201);
  const { data } = await saved.json();
  const updated = await settings.request.patch(new URL("preferences", base).href, { data: {
    vision: { channelId: data.channels[0].id, modelId: "vision" },
  } });
  assert.equal(updated.status(), 200);
  await settings.close();
  await page.bringToFront();
  await draft.focus();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await notice.waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "水杯草稿");
});

test("访客预览、注册回跳、普通用户导航与管理员路由守卫", async t => {
  const { page, url, mail, captchaCode, calls, advance } = await fixture(t);
  await page.clock.install();
  const context = "?next=%2Fcreate%2Fsuite&reason=action";
  const email = "designer@example.test";
  const login = new URL("/login" + context, url).href;
  await page.goto(login);
  const originalDocument = await page.evaluateHandle(() => document);
  await page.getByRole("link", { name: /立即注册/ }).click();
  assert.equal(page.url(), new URL("/register" + context, url).href);
  await page.getByText(/当前已填写的配置与所选图片已保留/).waitFor();
  await page.getByRole("link", { name: /返回预览/ }).click();
  await page.getByText("预览模式", { exact: true }).waitFor();
  assert.deepEqual(await page.locator("[aria-label=主导航] a").allInnerTexts(), ["首页", "创建", "商品库", "图片库", "配置"]);
  for (const [label, path] of [["登录", "/login"], ["注册", "/register"]]) {
    assert.equal(await page.getByRole("link", { name: label, exact: true }).getAttribute("href"), path + "?next=%2Fcreate%2Fsuite");
  }
  const registerLink = page.getByRole("link", { name: "注册", exact: true });
  const modifierClick = page.evaluate(() => new Promise(resolve => {
    document.addEventListener("click", event => {
      resolve(event.defaultPrevented);
      event.preventDefault(); // Observe whether React handled the click before the browser opens a tab.
    }, { once: true });
  }));
  await registerLink.click({ modifiers: ["ControlOrMeta"] });
  assert.equal(await modifierClick, false);
  await page.getByRole("link", { name: "登录", exact: true }).click();
  await page.getByRole("link", { name: /返回预览/ }).click();
  await registerLink.click();
  assert.ok(await originalDocument.evaluate(original => original === document));
  await page.locator('[name="email"]').fill(email);
  await page.locator('[name="username"]').fill("designer");
  await page.locator('[name="displayName"]').fill("设计师");
  await page.locator('[name="password"]').fill("abc123456");
  await page.locator('[name="confirmPassword"]').fill("abc123457");
  const challengeDialog = page.getByRole("dialog", { name: "验证后发送邮箱验证码" });
  const requestCode = page.getByRole("button", { name: "获取邮箱验证码" });
  assert.equal(await page.getByAltText("图形验证码").count(), 0);
  const address = page.locator('[name="email"]');
  await address.fill("missing-domain");
  await requestCode.click();
  assert.equal(await challengeDialog.count(), 0);
  assert.equal(await address.getAttribute("aria-invalid"), "true");
  await page.getByText("请输入有效的邮箱地址").waitFor();
  await address.fill(email);
  await requestCode.click();
  await challengeDialog.waitFor();
  const answer = challengeDialog.locator('[name="captchaCode"]');
  assert.ok(await answer.evaluate(input => input === document.activeElement));
  await answer.press("Escape");
  await challengeDialog.waitFor({ state: "hidden" });
  await requestCode.click();
  await challengeDialog.getByAltText("图形验证码").waitFor();
  const id = challengeDialog.locator('[name="captchaId"]');
  const firstId = await id.inputValue();
  await answer.fill("XXXX");
  await answer.press("Enter");
  await challengeDialog.getByRole("alert").filter({ hasText: "验证码错误" }).waitFor();
  await challengeDialog.getByAltText("图形验证码").waitFor();
  assert.notEqual(await id.inputValue(), firstId);
  await answer.fill(captchaCode);
  await answer.press("Enter");
  await challengeDialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "90 秒后重新获取" }).waitFor();
  assert.ok(await page.getByRole("button", { name: /秒后重新获取/ }).isDisabled());
  await page.clock.fastForward(89000);
  advance(89000);
  await page.getByRole("button", { name: /秒后重新获取/ }).waitFor();
  await page.clock.fastForward(1000);
  advance(1000);
  assert.ok(await page.getByRole("button", { name: "获取邮箱验证码" }).isEnabled());
  await page.locator('[name="emailCode"]').fill(mail.get("register" + email));
  await page.getByRole("button", { name: "注册账号" }).click();
  await page.getByRole("alert").filter({ hasText: "两次输入的密码不一致" }).waitFor();
  assert.ok(!calls.some(call => call.path === "/api/auth/register"));
  await page.locator('[name="password"]').fill("abc123457");
  await page.getByRole("alert").filter({ hasText: "两次输入的密码不一致" }).waitFor({ state: "hidden" });
  assert.equal(await page.locator('[name="confirmPassword"]').getAttribute("aria-invalid"), "false");
  const username = page.locator('[name="username"]');
  await username.fill("_designer");
  await username.blur();
  assert.equal(await username.getAttribute("aria-invalid"), "true");
  await page.getByText(/用户名格式不正确，.*首字符为字母或数字/).waitFor();
  await page.getByRole("button", { name: "注册账号" }).click();
  assert.ok(await username.evaluate(input => input.validity.patternMismatch && input === document.activeElement));
  await page.getByText(/用户名格式不正确，.*首字符为字母或数字/).waitFor();
  assert.ok(!calls.some(call => call.path === "/api/auth/register"));
  await username.fill("designer");
  await page.getByRole("button", { name: "注册账号" }).click();
  await page.waitForURL(new URL("/create/suite", url).href);
  await page.getByRole("button", { name: "设计师" }).click();
  await page.getByText("designer · 普通用户").waitFor();
  assert.equal(await page.locator("[aria-label=主导航] a").count(), 5);
  for (const path of ["/templates", "/admin/users", "/admin/users/", "/style-library?tab=templates"]) {
    const start = calls.length;
    await page.goto(new URL(path, url).href);
    await page.getByRole("heading", { name: /403.*无权访问/ }).waitFor();
    assert.ok(calls.slice(start).every(call => call.path === "/api/auth/session"));
  }
  await page.getByRole("button", { name: "设计师" }).click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page.waitForURL(url);
  await page.getByText("预览模式", { exact: true }).waitFor();

  await page.goto(login);
  await page.getByRole("link", { name: /忘记密码/ }).click();
  await page.locator('[name="email"]').fill(email);
  await requestCode.click();
  await challengeDialog.getByAltText("图形验证码").waitFor();
  await answer.fill(captchaCode);
  await answer.press("Enter");
  await page.getByRole("button", { name: /秒后重新获取/ }).waitFor();
  await page.locator('[name="emailCode"]').fill(mail.get("reset_password" + email));
  await page.locator('[name="password"]').fill("reset12345");
  await page.locator('[name="confirmPassword"]').fill("reset12345");
  await page.getByRole("button", { name: "重置密码" }).click();
  await page.waitForURL(login);
  await page.getByText("密码已重置，请使用新密码登录").waitFor();
  await page.getByAltText("图形验证码").waitFor();
  await page.locator('[name="username"]').fill(email);
  await page.locator('[name="password"]').fill("reset12345");
  await page.locator('[name="captchaCode"]').fill(captchaCode);
  await page.getByRole("button", { name: "登录工作台" }).click();
  await page.waitForURL(new URL("/create/suite", url).href);
});

test("未绑定邮箱时凭原密码修改，绑定后使用邮箱验证码修改，深链接退出返回首页", async t => {
  const { page, url, mail, captchaCode } = await fixture(t);
  const email = "admin@example.test";
  await page.goto(new URL("/products?selected=example#detail", url).href);
  await page.waitForURL(new URL("/login?next=%2Fproducts%3Fselected%3Dexample%23detail", url).href);
  await page.getByAltText("图形验证码").waitFor();
  await page.locator('[name="username"]').fill("admin");
  await page.locator('[name="password"]').fill("woshisheng_666");
  await page.locator('[name="captchaCode"]').fill(captchaCode);
  await page.getByRole("button", { name: "登录工作台" }).click();
  const account = page.getByRole("button", { name: "admin", exact: true });
  async function openChange() {
    await account.click();
    await page.getByRole("menuitem", { name: "修改密码", exact: true }).click();
  }
  const dialog = page.getByRole("dialog");
  async function passwords(oldValue, newValue) {
    await dialog.locator('[name="currentPassword"]').fill(oldValue);
    await dialog.locator('[name="password"]').fill(newValue);
    await dialog.locator('[name="confirmPassword"]').fill(newValue);
  }
  async function verify(purpose) {
    await dialog.getByRole("button", { name: "获取邮箱验证码" }).click();
    const challenge = page.getByRole("dialog", { name: "验证后发送邮箱验证码" });
    await challenge.getByAltText("图形验证码").waitFor();
    await challenge.locator('[name="captchaCode"]').fill(captchaCode);
    await challenge.getByRole("button", { name: "确认发送" }).click();
    await dialog.getByRole("button", { name: /秒后重新获取/ }).waitFor();
    await dialog.locator('[name="emailCode"]').fill(mail.get(purpose + email));
  }
  const menu = page.getByRole("menu");
  await account.click();
  await menu.getByText("admin · 管理员").click();
  await menu.getByText("未绑定邮箱").click();
  await page.getByRole("navigation", { name: "面包屑" }).click();
  await menu.waitFor({ state: "hidden" });
  await account.click();
  await menu.getByRole("menuitem", { name: "绑定邮箱" }).focus();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await account.evaluate(button => button === document.activeElement));
  await account.click();
  await menu.getByRole("menuitem", { name: "退出登录" }).press("Tab");
  await menu.waitFor({ state: "hidden" });
  await openChange();
  assert.equal(await dialog.locator('[name="emailCode"]').count(), 0);
  await passwords("woshisheng_666", "changed12345");
  await dialog.getByRole("button", { name: "修改密码" }).click();
  await dialog.waitFor({ state: "hidden" });
  await openChange();
  await dialog.getByRole("button", { name: "先绑定安全邮箱" }).click();
  await dialog.locator('[name="email"]').fill(email);
  await verify("bind_email");
  await dialog.getByRole("button", { name: "绑定邮箱" }).click();
  await dialog.waitFor({ state: "hidden" });
  await openChange();
  assert.equal(await dialog.locator('[name="email"]').inputValue(), email);
  await verify("change_password");
  await passwords("wrong", "changedagain123");
  await dialog.getByRole("button", { name: "修改密码" }).click();
  await dialog.getByRole("alert").waitFor();
  await passwords("changed12345", "changedagain123");
  await dialog.getByRole("button", { name: "修改密码" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.route("**/api/auth/session", async route => {
    const response = await route.fetch();
    const session = await response.json();
    session.data.user.emailVerified = false;
    await route.fulfill({ response, json: session });
  });
  await page.reload();
  await openChange();
  await dialog.getByLabel("当前密码").waitFor();
  assert.equal(await dialog.locator('[name="emailCode"]').count(), 0);
  await dialog.getByRole("button", { name: "关闭" }).click();
  await account.click();
  await page.getByRole("menuitem", { name: "退出登录" }).click();
  await page.waitForURL(url);
  await page.getByText("预览模式", { exact: true }).waitFor();
});

test("管理员从左侧用户管理完成开户、筛选、改密、禁用启用与确认删除", async t => {
  const { page, url, captchaCode } = await fixture(t);
  await page.goto(new URL("/login", url).href);
  await page.locator('[name="username"]').fill("admin");
  await page.locator('[name="password"]').fill("woshisheng_666");
  await page.locator('[name="captchaCode"]').fill(captchaCode);
  await page.getByRole("button", { name: "登录工作台" }).click();
  await page.locator("[aria-label=主导航] a").filter({ hasText: "用户" }).click();
  await page.waitForURL("**/admin/users");
  await page.goto(new URL("/admin/users/", url).href);
  const self = page.getByRole("row").filter({ hasText: "当前账号" });
  for (const name of ["禁用", "强制下线", "删除"]) assert.ok(await self.getByRole("button", { name, exact: true }).isDisabled());
  const dialog = page.getByRole("dialog");
  const btn = (scope, name) => scope.getByRole("button", { name, exact: true });
  await btn(page, "＋ 新建用户").click();
  await dialog.getByLabel("用户名", { exact: true }).fill("tester");
  await dialog.getByLabel("显示昵称（选填）").fill("Design");
  await dialog.getByLabel("绑定邮箱（选填）").fill("tester@example.org");
  await btn(dialog, "随机生成").click();
  await btn(dialog, "创建账号").click();
  await page.getByRole("searchbox").fill("SIGN");
  await page.getByRole("searchbox").press("Enter");
  await page.getByRole("combobox", { name: "筛选角色" }).click();
  await page.getByRole("option", { name: "普通用户" }).click();
  const row = page.getByRole("row").filter({ hasText: "@tester" });
  await btn(row, "重置密码").click();
  await btn(dialog, "确认重置密码").click();
  await dialog.locator("output").waitFor();
  await page.mouse.click(1, 1); // Click the backdrop outside the password dialog.
  assert.match(await dialog.locator("output").innerText(), /^[a-zA-Z0-9]{12}$/);
  await btn(dialog, "完成").click();
  const confirmation = page.getByRole("alertdialog");
  await btn(row, "强制下线").click();
  await btn(confirmation, "确认强制下线").click();
  await btn(row, "禁用").click();
  await btn(confirmation, "确认禁用").click();
  await btn(page, "仅已禁用").click();
  await btn(row, "启用").click();
  await btn(confirmation, "确认启用").click();
  await page.getByText("未找到匹配的账号").waitFor();
  await btn(page, "仅正常").click();
  await btn(row, "删除").click();
  assert.ok(await btn(confirmation, "确认删除").isDisabled());
  await confirmation.getByLabel("输入用户名确认删除").fill("TESTER");
  assert.ok(await btn(confirmation, "确认删除").isDisabled());
  await confirmation.getByLabel("输入用户名确认删除").fill("tester");
  await btn(confirmation, "确认删除").click();
  await btn(page, "已删除归档").click();
  await row.waitFor();
  assert.equal(await row.getByRole("button").count(), 0);
});

test("访客从空态和写操作进入对应认证页，爆款视频辅助操作保留当前文档", async t => {
  const { page, url } = await fixture(t, { viralVideoRepository: new MemoryViralVideoRepository() });
  const goto = path => page.goto(new URL(path, url).href);
  await goto("/assets");
  await page.evaluate(() => { window.beforeEmptyStateLink = true; });
  await page.locator(".guest-preview").getByRole("link", { name: "注册账号" }).click();
  await page.waitForURL(new URL("/register?next=%2Fassets", url).href);
  assert.equal(await page.evaluate(() => window.beforeEmptyStateLink), true);
  const button = name => page.getByRole("button", { name, exact: true });
  for (const [path, name] of [["/products", "新建商品卡"], ["/settings", "新增渠道"], ["/create/canvas", "新建空白画布"]]) {
    await goto(path);
    await button(name).click();
    await page.waitForURL(new URL("/login?next=" + encodeURIComponent(path) + "&reason=action", url).href);
  }
  for (const action of ["AI 帮写", "AI 生成达人", "上传达人", "管理/新增钩子"]) {
    await goto("/create/viral-video");
    await page.evaluate(() => { window.beforeGuestAction = true; });
    if (action === "上传达人") {
      await button("我的达人").click();
      await button("上传达人").click();
    } else if (action === "AI 生成达人") {
      await button(action).click();
      await page.getByRole("form", { name: "生成出镜达人" }).getByRole("button", { name: action }).click();
    } else {
      if (action === "管理/新增钩子") await page.getByText("开头钩子库", { exact: true }).click();
      await button(action).click();
    }
    await page.waitForURL(new URL("/login?next=%2Fcreate%2Fviral-video&reason=action", url).href);
    assert.equal(await page.evaluate(() => window.beforeGuestAction), true);
  }
});

test("访客预览仅访问公开接口，五个入口刷新、登录认领与换号恢复草稿", async t => {
  const roles = await createRoleSessions();
  const repository = new MemorySuiteRepository();
  const storage = new MemoryStorage();
  const cards = new MemoryProductCardRepository();
  const reader = await roles.repo.findUserByUsername("reader");
  const date = new Date().toISOString();
  const card = await runWithOwnerUserId(reader.id, () => cards.create({
    id: crypto.randomUUID(), fields: { ...emptyProductCardFields(), name: "测试商品卡" },
    status: "published", revision: 1, images: [], sourceSessionId: null, createdAt: date, updatedAt: date,
  }));
  const { page, url, calls } = await fixture(t, {
    repository, storage, productCardRepository: cards,
    platformRepository: new MemoryPlatformRepository([{ code: "amazon", name: "Amazon", marketScope: "overseas", sortOrder: 1, mainImageBackground: "pure_white_required" }]),
    authService: roles.service, viralVideoRepository: new MemoryViralVideoRepository(),
    modelSettings: new ModelSettings(new MemoryModelSettingsRepository()),
  });
  const errors = [];
  const writes = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/api/") && !path.startsWith("/api/auth/") && req.method() !== "GET") writes.push(path);
  });
  const goto = path => page.goto(new URL(path, url).href);
  for (const path of ["/products", "/assets", "/style-library", "/settings", "/settings/preferences", "/create/canvas"]) {
    await goto(path);
    await page.locator(".guest-preview-page").waitFor();
    assert.equal(await page.locator(".guest-preview a").first().getAttribute("href"), "/login?next=" + encodeURIComponent(path));
  }
  const inputs = [
    ["/", "新品商品信息输入", "选择供应商参考图", "开始建档"],
    ["/create/suite", "商品卖点与生成要求", "上传商品原图", /一键生成套图/],
    ["/create/aplus", "商品卖点与生成要求", "上传商品原图", "生成策划方案"],
    ["/create/replica", "统一复刻要求", "上传参考图", /一键复刻/],
    ["/create/viral-video", /商品卖点 & 视频要求/, "上传商品原图", /生成 .* 条爆款视频/],
  ];
  const image = page.getByRole("img", { name: "gan65-product.jpg", exact: true });
  for (const [path, label, upload, action] of inputs) {
    await goto(path);
    if (path === "/create/viral-video") {
      await page.getByRole("button", { name: "陈默", exact: true }).click();
      await page.getByRole("button", { name: "我的达人", exact: true }).click();
      await page.getByText("登录后查看我的达人").waitFor();
    }
    if (path === "/create/suite") {
      await page.getByRole("button", { name: "高级设置", exact: true }).click();
      for (const [name, value] of [["分辨率", "2K"], ["比例", "3:4"]]) {
        await page.getByRole("combobox", { name, exact: true }).click();
        await page.getByRole("option", { name: value, exact: true }).click();
      }
      await page.getByRole("button", { name: "生成记录", exact: true }).click();
      await page.getByText("登录后查看生成记录").waitFor();
      await page.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
      await page.getByRole("button", { name: /选择商品信息卡/ }).click();
      await page.getByText("登录后查看商品信息卡").waitFor();
      await page.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
    }
    await page.getByLabel(label).fill("测试草稿 " + path);
    await page.getByLabel(upload, { exact: true }).setInputFiles("apps/web/public/assets/gan65-product.jpg");
    await image.waitFor();
    if (path === "/create/suite") {
      const tight = "gan65-product-tight.jpg";
      await page.getByLabel(upload, { exact: true }).setInputFiles("apps/web/public/assets/" + tight);
      const thumbnails = page.getByRole("group", { name: /^已选原图 / });
      await thumbnails.filter({ has: page.getByAltText(tight, { exact: true }) })
        .dragTo(thumbnails.filter({ has: image }));
      await page.waitForFunction(name => document.querySelector('[aria-label^="已选原图 "] img')?.alt === name, tight);
      await page.getByRole("button", { name: "AI 帮写", exact: true }).click();
      await page.waitForURL(new URL("/login?next=" + encodeURIComponent(path) + "&reason=action", url).href);
      await goto(path);
      await image.waitFor();
    }
    if (path === "/") {
      await page.getByLabel("上传 .txt 文本附件").setInputFiles({ name: "资料.txt", mimeType: "text/plain", buffer: Buffer.from("规格") });
      await page.getByLabel("移除文本附件 资料.txt").waitFor();
    }
    await page.getByRole("button", { name: action, exact: true }).click();
    await page.waitForURL(new URL("/login?next=" + encodeURIComponent(path) + "&reason=action", url).href);
    await goto(path);
    assert.equal(await page.getByLabel(label).inputValue(), "测试草稿 " + path);
    await image.waitFor();
  }
  assert.ok(calls.every(call => call.status !== 401 && ["/api/auth/session", "/api/auth/captcha", "/api/platforms", "/api/viral-video/creators"].includes(call.path)), JSON.stringify(calls));
  assert.ok(calls.filter(call => call.path === "/api/viral-video/creators").every(call => new URLSearchParams(call.query).get("scope") === "system"));
  for (const path of ["/?session=id", "/create/suite/id", "/create/canvas/id", "/create/viral-video/id",
    "/reverse/id", "/suites/id/board", "/create/aplus?productCardId=id#detail", "/products?selected=id", "/templates", "/admin/users"]) {
    await goto(path);
    await page.waitForURL(new URL("/login?next=" + encodeURIComponent(path), url).href);
  }

  await goto("/login?next=%2F&reason=action");
  await page.locator('[name="username"]').fill("reader");
  await page.locator('[name="password"]').fill("fixture-password");
  await page.locator('[name="captchaCode"]').fill("AB2Z");
  await page.getByRole("button", { name: "登录工作台" }).click();
  await page.waitForURL(url);
  await page.getByLabel("移除文本附件 资料.txt").waitFor();
  let currentAccount = "reader";
  for (const account of ["reader", "admin", "reader"]) {
    const hasDraft = account === "reader";
    if (account !== currentAccount) {
      await page.getByRole("button", { name: currentAccount, exact: true }).click();
      await page.getByRole("menuitem", { name: "退出登录" }).click();
      await page.getByText("预览模式", { exact: true }).waitFor();
      assert.equal(await page.getByLabel(/商品卖点 & 视频要求/).inputValue(), "");
      await goto("/login");
      await page.locator('[name="username"]').fill(account);
      await page.locator('[name="password"]').fill("fixture-password");
      await page.locator('[name="captchaCode"]').fill("AB2Z");
      await page.getByRole("button", { name: "登录工作台" }).click();
      await page.waitForURL(url);
      currentAccount = account;
    }
    for (const [path, label] of inputs) {
      await goto(path);
      assert.equal(await page.getByLabel(label).inputValue(), hasDraft ? "测试草稿 " + path : "");
      if (path === "/") {
        const attachment = page.getByLabel("移除文本附件 资料.txt");
        if (hasDraft) await attachment.waitFor();
        else assert.equal(await attachment.count(), 0);
        const files = await page.evaluate(() => Object.entries(localStorage)
          .filter(([key]) => key.startsWith("picagent:home:files:")).map(([, value]) => value));
        assert.equal(files.length, 1);
        assert.doesNotMatch(files[0], /bytesBase64|previewUrl|base64,/);
      }
      if (hasDraft && path === "/create/suite") {
        await page.getByRole("button", { name: "高级设置", exact: true }).click();
        assert.equal(await page.getByRole("combobox", { name: "分辨率", exact: true }).textContent(), "2K");
        assert.equal(await page.getByRole("combobox", { name: "比例", exact: true }).textContent(), "3:4");
      }
      if (hasDraft) await image.waitFor();
      else assert.equal(await image.count(), 0);
    }
  }
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(":guest"))), []);
  const blobKeys = await page.evaluate(() => new Promise((resolve, reject) => {
    const db = indexedDB.open("picagent-drafts");
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const keys = db.result.transaction("blobs").objectStore("blobs").getAllKeys();
      keys.onsuccess = () => { db.result.close(); resolve(keys.result); };
    };
  }));
  assert.equal(blobKeys.length, 7, JSON.stringify(blobKeys));
  assert.ok(blobKeys.every(key => key.startsWith("user:")));
  assert.deepEqual(writes, []);
  assert.deepEqual(await repository.listSuites(), []);
  assert.deepEqual(storage.keys(), []);
  assert.equal(await page.getByRole("button", { name: "陈默", exact: true }).getAttribute("aria-pressed"), "true");
  // No model is configured for reader yet. Keep both the text and original
  // without opening an upload suite until the user explicitly retries.
  await goto("/create/suite");
  await image.waitFor();
  await page.getByText(/尚未配置默认视觉与生图模型/).waitFor();
  await page.getByRole("button", { name: "AI 帮写" }).click();
  await page.getByText("请先配置默认视觉模型", { exact: false }).waitFor();
  assert.deepEqual(writes, []);
  await page.getByRole("button", { name: /一键生成套图/ }).click();
  assert.deepEqual(writes, []);
  await image.waitFor();
  await goto("/create/aplus");
  await image.waitFor();
  await page.getByText(/尚未配置默认.*模型/).waitFor();
  await page.getByRole("button", { name: "生成策划方案" }).click();
  await page.getByText("请先配置默认视觉模型", { exact: false }).waitFor();
  await page.getByRole("button", { name: "关闭提示" }).click();
  await page.getByRole("button", { name: /选择商品信息卡/ }).click();
  const picker = page.getByRole("dialog", { name: "选择商品信息卡" });
  await picker.locator(`[data-picker-card-id="${card.id}"]`).click();
  await picker.getByRole("button", { name: "确认选择" }).click();
  await page.getByRole("button", { name: "AI 帮写" }).click();
  await page.getByText("请先配置默认视觉模型", { exact: false }).waitFor();
  assert.deepEqual(writes, []);
  const reference = { channelId: "test", modelId: "offline" };
  for (const [path, action, endpoint] of [
    ["/create/suite", /一键生成套图/, "/api/suites/one-click-generate"],
    ["/create/aplus", "生成策划方案", "/api/aplus"],
  ]) {
    const start = calls.length;
    const settingsGate = Promise.withResolvers();
    const modelRoute = "**/api/model-settings";
    await page.route(modelRoute, async route => {
      await settingsGate.promise;
      await route.fulfill({ json: {
        data: { channels: [], preferences: { image: reference, vision: reference, video: null } },
      } });
    });
    await goto(path);
    await image.waitFor();
    assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), "测试草稿 " + path);
    const settingsRead = page.waitForResponse(res => new URL(res.url()).pathname === "/api/model-settings");
    try {
      await page.getByRole("button", { name: action }).click();
      await page.getByText("正在读取模型设置，请稍后再试。").waitFor();
      assert.equal(await page.getByText(/请先配置默认|尚未配置默认/).count(), 0);
      assert.equal(new URL(page.url()).pathname, path);
    } finally { settingsGate.resolve(); }
    await settingsRead;
    if (path === "/create/suite") {
      await page.route("**/api/suites/ai-write", async route => {
        const payload = route.request().postDataJSON();
        assert.equal(payload.suiteId, undefined);
        assert.equal(payload.images.length, 2);
        assert.ok(payload.images.every(image => image.startsWith("data:image/jpeg;base64,")));
        await route.fulfill({ json: { data: { suggestion: "帮写建议" } } });
      }, { times: 1 });
      await page.getByRole("button", { name: "AI 帮写", exact: true }).click();
      const undo = page.getByRole("button", { name: "撤销帮写", exact: true });
      await undo.waitFor();
      assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), "帮写建议");
      await undo.click();
      assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), "测试草稿 " + path);
      assert.deepEqual(await runWithOwnerUserId(reader.id, () => repository.listSuites()), []);
      let attempts = 0;
      const uploadPath = "**/input-images";
      await page.route(uploadPath, route => {
        if (route.request().method() === "POST" && ++attempts === 2) {
          return route.fulfill({ status: 500, json: { error: { message: "第二张上传失败" } } });
        }
        return route.continue();
      });
      const deletion = page.waitForResponse(res => res.request().method() === "DELETE" && /\/api\/suites\/[^/]+$/.test(new URL(res.url()).pathname));
      await page.getByRole("button", { name: action }).click();
      assert.ok((await deletion).ok());
      await page.getByText("第二张上传失败").waitFor();
      assert.equal(attempts, 2);
      assert.deepEqual(await runWithOwnerUserId(reader.id, () => repository.listSuites()), []);
      await page.unroute(uploadPath);
      await goto(path);
      await image.waitFor();
      assert.equal(await page.getByRole("group", { name: /^已选原图 / }).count(), 2);
      assert.equal(await page.getByLabel("商品卖点与生成要求").inputValue(), "测试草稿 " + path);
    }
    const generated = page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === endpoint);
    await page.getByRole("button", { name: action }).click();
    const payload = (await generated).postDataJSON();
    await page.unroute(modelRoute);
    assert.ok(payload.suiteId);
    const originals = await repository.getInputImages(payload.suiteId);
    assert.deepEqual(originals.map(img => img.originalFilename), path === "/create/suite"
      ? ["gan65-product-tight.jpg", "gan65-product.jpg"] : ["gan65-product.jpg"]);
    assert.ok(calls.slice(start).some(call => call.path === "/api/suites/" + payload.suiteId + "/input-images" && call.status === 201));
    assert.ok(!await page.evaluate(() => Object.keys(localStorage).some(key => key.includes(":pending-originals:user:") && key.startsWith("picagent:" + (location.pathname.includes("aplus") ? "aplus" : "suite-studio")))));
  }
  assert.deepEqual(errors, []);
});

test("草稿认领中断后先恢复到原账号，再认领后续访客输入与附件", async t => {
  const { page, url } = await fixture(t);
  await page.goto(url);
  const result = await page.evaluate(async () => {
    const { scopedStorage, scopedBlobs, claimGuestDraft } = await import("/src/lib/draft-scope.ts");
    const key = "picagent:home:message";
    const guest = scopedStorage("guest");
    const guestFiles = scopedBlobs("guest", "home");
    guest.setItem(key, "第一份草稿");
    await guestFiles.putBlob("first", new Blob(["first"]));
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === key + ":user:a") throw new DOMException("模拟写入失败", "QuotaExceededError");
      return original.call(this, k, v);
    };
    let error;
    try { await claimGuestDraft("home", "user:a"); }
    catch (e) { error = e.name; }
    finally { Storage.prototype.setItem = original; }

    guest.setItem(key, "新的访客输入");
    await guestFiles.putBlob("second", new Blob(["second"]));
    await claimGuestDraft("home", "user:b");
    return {
      error, a: scopedStorage("user:a").getItem(key), b: scopedStorage("user:b").getItem(key),
      guest: guest.getItem(key), first: await (await scopedBlobs("user:a", "home").getBlob("first"))?.text(),
      second: await (await scopedBlobs("user:b", "home").getBlob("second"))?.text(),
      guestFile: await guestFiles.getBlob("second"),
    };
  });
  assert.deepEqual(result, { error: "QuotaExceededError", a: "第一份草稿", b: "新的访客输入", guest: null, first: "first", second: "second", guestFile: null });
});

test("认领记录损坏时可跳过恢复，访客草稿保留供稍后重试", async t => {
  const { reader, service } = await createRoleSessions();
  const { page, url } = await fixture(t, { authService: service });
  const [name, value] = reader.cookie.split("=");
  await page.context().addCookies([{ name, value, url }]);
  await page.addInitScript(() => {
    localStorage.setItem("picagent:home:message:guest", "保留的草稿");
    localStorage.setItem("picagent:claim:home", "{");
  });
  await page.goto(url);
  await page.getByRole("button", { name: "暂时跳过恢复，进入工作台" }).click();
  assert.equal(await page.getByLabel("新品商品信息输入").inputValue(), "");
  assert.equal(await page.evaluate(() => localStorage.getItem("picagent:home:message:guest")), "保留的草稿");
});

test("内网 HTTP 跨标签页并发认领时，迟到的标签页不能覆写账号草稿和附件", async t => {
  const { page, url } = await fixture(t);
  const other = await page.context().newPage();
  await page.context().addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  await Promise.all([page.goto(url), other.goto(url)]);
  for (const secondOwner of ["user:a", "user:b"]) {
    await page.evaluate(async () => {
      const { scopedStorage, scopedBlobs, claimGuestDraft } = await import("/src/lib/draft-scope.ts");
      const { createIdbBlobStore } = await import("/src/lib/draft-storage.ts");
      const store = createIdbBlobStore({ dbName: "picagent-drafts", storeName: "blobs" });
      const key = "picagent:home:message";
      scopedStorage("guest").setItem(key, "访客输入");
      scopedStorage("user:b").setItem(key, "B 的输入");
      await scopedBlobs("guest", "home").putBlob("file", new Blob(["访客附件"]));
      await scopedBlobs("user:b", "home").putBlob("file", new Blob(["B 的附件"]));
      let resume;
      const gate = new Promise(resolve => { resume = resolve; });
      let prepared;
      const ready = new Promise(resolve => { prepared = resolve; });
      window.resumeClaim = resume;
      window.claimFinished = claimGuestDraft("home", "user:a", {
        async withClaimTransaction(...args) {
          await store.withClaimTransaction(...args);
          prepared();
          await gate;
        },
      });
      await ready;
    });
    await other.evaluate(async owner => {
      const { claimGuestDraft, scopedStorage } = await import("/src/lib/draft-scope.ts");
      await claimGuestDraft("home", owner);
      scopedStorage("user:a").setItem("picagent:home:message", "新编辑");
    }, secondOwner);
    const result = await page.evaluate(async () => {
      window.resumeClaim();
      await window.claimFinished;
      const { scopedStorage, scopedBlobs } = await import("/src/lib/draft-scope.ts");
      return Promise.all(["user:a", "user:b", "guest"].map(async owner => [
        scopedStorage(owner).getItem("picagent:home:message"),
        await (await scopedBlobs(owner, "home").getBlob("file"))?.text(),
      ]));
    });
    assert.deepEqual(result, [["新编辑", "访客附件"], ["B 的输入", "B 的附件"], [null, undefined]]);
  }
});

test("首页文本草稿恢复写入后清除保存失败提示", async t => {
  const { page, url } = await fixture(t);
  await page.goto(url);
  const input = page.getByLabel("新品商品信息输入");
  await input.waitFor();
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "picagent:home:message:guest") {
        Storage.prototype.setItem = save;
        throw new DOMException("模拟空间不足", "QuotaExceededError");
      }
      return save.call(this, key, value);
    };
  });
  const error = page.getByText("浏览器未能保存文本，刷新前请检查本地存储空间与权限。");
  await input.fill("第一次保存");
  await error.waitFor();
  await input.fill("再次保存");
  await error.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => localStorage.getItem("picagent:home:message:guest")), "再次保存");
});

test("1440×900 认证、管理页与账号弹窗的布局、图片快照和模型密钥脱敏", async t => {
  const { service, admin } = await createRoleSessions();
  const { page, url } = await fixture(t, { authService: service, modelSettings: new ModelSettings(new MemoryModelSettingsRepository()) });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const goto = path => page.goto(new URL(path, url).href, { waitUntil: "networkidle" });
  const button = name => page.getByRole("button", { name, exact: true });
  const check = async name => {
    const issues = await page.evaluate(() => {
      const issues = [];
      const overlay = document.querySelector('[role="dialog"]:not([aria-hidden]), [role="menu"], [role="alertdialog"]');
      const root = overlay || document.body;
      for (const el of [document.documentElement, root, ...root.querySelectorAll("main, header, aside, table, [role=region]")]) {
        if (el.scrollWidth > el.clientWidth + 1) issues.push(el.tagName + " 水平溢出");
      }
      for (const el of root.querySelectorAll("a, button, input:not([type=hidden]), h1, h2, [role=menuitem]")) {
        const r = el.getBoundingClientRect();
        const css = getComputedStyle(el);
        if (!r.width || !r.height || el.closest('[aria-hidden="true"]')) continue;
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const label = el.getAttribute("aria-label") || el.innerText || el.name;
        if (r.left < -1 || r.right > innerWidth + 1) issues.push(label + " 超出页面");
        if (css.opacity === "0" || css.color === css.backgroundColor || css.color === "rgba(0, 0, 0, 0)") issues.push(label + " 文字不可见");
        if (y <= 0 || y >= innerHeight || el.matches(":disabled") || css.pointerEvents === "none") continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && !el.contains(hit)) issues.push(label + " 被遮挡");
      }
      return issues;
    });
    if (process.env.PICAGENT_LAYOUT_DIR) await page.screenshot({ path: process.env.PICAGENT_LAYOUT_DIR + "/" + name + ".png" });
    assert.deepEqual(issues, [], name + " " + issues.join("，"));
  };
  assert.deepEqual(page.viewportSize(), { width: 1440, height: 900 });
  for (const path of ["login", "register", "forgot-password"]) {
    await goto("/" + path + "?next=%2Fassets&reason=action");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await check(path);
  }

  const [name, value] = admin.cookie.split("=");
  await page.context().addCookies([{ name, value, url }]);
  const snapshot = "保留商品的外形与材质，".repeat(12) + "最后一行";
  const version = { templateId: "example", templateVersionId: "version-original", versionNo: 1, name: "白底商品精修",
    body: "保留商品原貌，生成符合平台规则的白底图。", status: "published", userPromptTemplate: "商品原图" };
  await page.route("**/api/library/resources?*", route => {
    const image = route.request().url().includes("scope=image");
    const item = { id: "example", resourceVersionId: "version-original", title: version.name, status: "published",
      updatedAt: "2026-11-01T00:00:00Z", stage: "base_refine", summary: "1024 × 1024",
      ...image ? { resourceType: "base_image", source: {}, previewUrl: "/assets/gan65-product.jpg",
        promptSnapshot: { finalPrompt: snapshot, templateVersionId: "version-frozen" } }
        : { resourceType: "prompt_template", source: version, templateVersionId: version.templateVersionId } };
    return route.fulfill({ json: { data: { items: [item], total: 1, page: 1, pageSize: 24 } } });
  });
  await page.route("**/api/prompt-templates/example/versions", route => route.fulfill({ json: { data: [version] } }));
  await goto("/assets");
  await page.getByRole("article").click();
  assert.equal(await page.getByRole("dialog").count(), 0);
  const inspector = page.getByRole("complementary", { name: "图片详情" });
  await inspector.getByText(snapshot, { exact: true }).waitFor();
  await inspector.getByText("模板版本 · version-frozen").waitFor();
  await check("assets");
  await goto("/templates");
  assert.ok(await page.getByLabel("System Prompt").evaluate(input => input.readOnly));
  assert.equal(await button("保存草稿").count(), 0);
  await check("templates");
  await goto("/settings");
  await button("新增渠道").click();
  await page.getByLabel("渠道名称").fill("示例渠道");
  await page.getByLabel("接口地址").fill("https://1.1.1.1/v1");
  await page.getByLabel("API Key").fill("fixture-key");
  await button("添加模型").click();
  await page.route("**/api/model-settings/models", route => route.fulfill({ json: { data: { modelIds: ["example-model"] } } }));
  await button("拉取模型列表").click();
  await page.getByRole("checkbox", { name: "example-model" }).check();
  await button("确定").click();
  await page.getByLabel("生图", { exact: true }).check();
  await button("保存渠道").click();
  await page.getByText("API Key 已配置").waitFor();
  assert.ok(!(await page.content()).includes("fixture-key"));
  await check("settings");
  await button("编辑 示例渠道").click();
  assert.equal(await page.getByLabel("API Key").inputValue(), "");
  await check("channel");
  await button("取消").click();
  await page.getByRole("tab", { name: "偏好设置" }).click();
  await page.getByRole("combobox", { name: "默认生图模型" }).waitFor();
  await check("preferences");
  await page.getByRole("tab", { name: "渠道" }).click();
  await button("删除 示例渠道").click();
  await button("确认删除").click();
  await page.getByText(/暂无渠道/).waitFor();

  await goto("/admin/users");
  await page.getByText("@reader", { exact: true }).waitFor();
  await check("users");
  await button("＋ 新建用户").click();
  await check("create-user");
  await button("取消").click();
  for (const label of ["修改密码", "绑定邮箱"]) {
    await button("admin").click();
    const item = page.getByRole("menuitem", { name: label });
    await item.waitFor();
    await check("account-menu");
    await item.click();
    await button(label).waitFor();
    await check(label);
    await button("关闭").click();
  }
  assert.deepEqual(errors, []);
});
