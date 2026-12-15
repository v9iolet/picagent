import { fulfillApi } from "./offline-http.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createServer } from "./offline-vite.mjs";
import { chromium } from "playwright";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { randomUUID } from "node:crypto";
import { MemoryViralVideoRepository } from "@picagent/core/repositories/memory-viral-video-repository";
import { hookMediaStorage } from "./viral-hook-media-fixture.mjs";

test("分类、预览播放、引用、弹窗管理和清空槽位", async (t) => {
  const viralVideoRepository = new MemoryViralVideoRepository();
  const [base] = await viralVideoRepository.listHooks("all", null, 1);
  for (let i = 1; i <= 20; i++) {
    await viralVideoRepository.createHook({
      ...base,
      id: randomUUID(),
      name: "跨页钩子" + i,
      categoryCode: "talking_hook",
      sortOrder: 100 + i,
    });
  }
  const clip = await readFile(new URL("./fixtures/viral-video-vertical.mp4", import.meta.url));
  const app = createSuiteStudioApp({
    viralVideoRepository,
    repository: new MemorySuiteRepository(),
    storage: await hookMediaStorage(clip),
  });
  const vite = await createServer({
    configFile: false, resolve: { dedupe: ["@tanstack/react-query"] },
    cacheDir: "node_modules/.vite-browser-hooks",
    server: { host: "127.0.0.1", port: 0 },
    esbuild: { jsx: "automatic" },
    optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-runtime", "react-dom"] },
  });
  await vite.listen();
  t.after(() => vite.close());
  const origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mediaUrl = "https://cdn.example.com/hook.mp4";
  let uploads = 0;
  const uploaded = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.href === mediaUrl) return route.fulfill({ contentType: "video/mp4", body: clip });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<div id="root"></div><script type="module" src="/tests/fixtures/hook-library.tsx"></script>',
      });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const isUpload = url.pathname.endsWith("/hooks/upload");
    if (isUpload) {
      uploads++;
      uploaded.resolve(route.request().postDataBuffer());
      await release.promise;
    }
    return fulfillApi(app, route);
  });
  await page.goto(origin);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const panel = page.getByRole("region", { name: "开头钩子库" });
  const field = page.getByRole("region", { name: "参考开头钩子" });
  await btn("选择开头钩子").click();
  for (const label of ["痛点直击", "质感特写"]) {
    await btn(label).click();
    await panel.getByRole("status").filter({ hasText: /该分类暂无内置钩子.*上传自己的钩子/ }).waitFor();
    assert.equal(await panel.getByRole("article").count(), 0);
    assert.equal(await panel.getByRole("alert").count(), 0);
    assert.ok(await btn("＋ 管理/新增钩子").isEnabled());
    assert.equal(await btn(label).getAttribute("aria-pressed"), "true");
    if (process.env.VIDEO_SCREENSHOTS) {
      await page.screenshot({ path: process.env.VIDEO_SCREENSHOTS + "/" + label + ".png", animations: "disabled" });
    }
  }
  await btn("视觉冲击").click();
  const nextName = "冰块激起水花，落定露出整只杯子";
  await panel.getByText(nextName, { exact: true }).waitFor();
  assert.equal(await panel.getByRole("article").count(), 2);
  await btn("预览小物贴近镜头，退回掌心看清真身").click();
  const dialog = page.getByRole("dialog");
  await page.waitForFunction(() => document.querySelector('[role="dialog"] video')?.readyState >= 2);
  await btn("下一条").click();
  await dialog.getByRole("heading", { name: nextName }).waitFor();
  await dialog.getByText("使用此开头").click();
  await field.getByText(nextName, { exact: true }).waitFor();
  await btn("＋ 管理/新增钩子").click();
  const choose = async (name, label = "选择钩子") => {
    await dialog.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await choose("跨页钩子20");
  assert.equal(await dialog.getByLabel("名称", { exact: true }).inputValue(), "跨页钩子20");
  assert.ok(await dialog.getByLabel("名称", { exact: true }).isDisabled());
  assert.equal(await dialog.getByRole("button", { name: "删除钩子" }).count(), 0);
  await choose("新增钩子");
  await dialog
    .getByLabel("视频文件")
    .setInputFiles({ name: "hook.mp4", mimeType: "video/mp4", buffer: clip });
  for (const [name, intro, sort, message] of [
    ["  ", "推近", "0", "名称须为"],
    ["名称", "  ", "0", "镜头手法须为"],
    ["名称", "推近", "2147483648", "排序须为"],
  ]) {
    await dialog.getByLabel("名称", { exact: true }).fill(name);
    await dialog.getByLabel("镜头手法").fill(intro);
    await dialog.getByLabel("排序").fill(sort);
    await btn("保存钩子").click();
    await dialog.getByRole("alert").filter({ hasText: message }).waitFor();
    assert.equal(uploads, 0);
  }
  await dialog.getByLabel("名称", { exact: true }).fill("本地竖屏钩子");
  await dialog.getByLabel("排序").fill("0");
  const cover = await readFile("apps/web/public/assets/gan65-product.jpg");
  await dialog.getByLabel("视频封面（选填）").setInputFiles({ name: "cover.jpg", mimeType: "image/jpeg", buffer: cover });
  await btn("保存钩子").click();
  await dialog.getByRole("progressbar", { name: /上传视频与封面/ }).waitFor();
  const body = await uploaded.promise;
  assert.ok(body.includes(clip));
  assert.ok(body.includes(cover));
  release.resolve();
  await panel.getByText("本地竖屏钩子", { exact: true }).waitFor();
  assert.equal(uploads, 1);
  await btn("全部").click();
  await btn("＋ 管理/新增钩子").click();
  await choose("本地竖屏钩子");
  await dialog.getByLabel("名称", { exact: true }).fill("浏览器测试钩子");
  await dialog.getByLabel("镜头手法").fill("跟拍商品亮相。");
  await choose("外部公网 HTTPS 链接", "视频来源");
  await dialog.getByLabel("视频链接", { exact: true }).fill(mediaUrl);
  await dialog.getByLabel("时长（秒）").fill("3.3333333333333335");
  await btn("保存钩子").click();
  const card = panel.getByRole("article").filter({ hasText: "浏览器测试钩子" });
  const player = card.locator("video");
  await card.getByText("3.3s", { exact: true }).waitFor();
  assert.equal(await btn("全部").getAttribute("aria-pressed"), "true");
  const element = await player.elementHandle();
  await card.hover();
  await page.waitForFunction(v => !v.paused && v.currentTime > 0, element);
  assert.ok(await player.evaluate((v) => v.muted && v.loop));
  await panel.getByRole("heading").hover();
  await page.waitForFunction(v => v.paused, element);
  await page.getByRole("switch").check();
  await page.waitForFunction(v => !v.paused && v.currentTime > 0, element);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForFunction(v => v.paused, element);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(v => !v.paused, element);
  await card.getByText("使用此开头").click();
  await field.getByText("浏览器测试钩子", { exact: true }).waitFor();
  await field.getByText("3.3s", { exact: true }).waitFor();
  await field.getByRole("button", { name: "预览浏览器测试钩子" }).click();
  await page.waitForFunction(v => v.paused, element);
  assert.equal(await dialog.locator("video").evaluate((v) => v.muted), false);
  await btn("关闭").click();
  await btn("＋ 管理/新增钩子").click();
  await choose("浏览器测试钩子");
  await btn("删除钩子").click();
  await btn("确认删除").click();
  await field.getByRole("button", { name: "选择开头钩子" }).waitFor();
  await card.waitFor({ state: "detached" });
  // Two different hooks may point at the same media URL. Navigation starts a new player.
  for (const [name, sortOrder] of [
    ["同源预览甲", -2],
    ["同源预览乙", -1],
  ]) {
    const created = await app.request("POST", "/api/viral-video/hooks", {
      body: {
        name,
        sortOrder,
        intro: "侧光推近",
        categoryCode: "product_closeup",
        videoSourceKind: "external_url",
        externalVideoUrl: mediaUrl,
        durationSeconds: 4,
      },
    });
    assert.equal(created.status, 201);
  }
  await btn("质感特写").click();
  await btn("预览同源预览甲").click();
  const firstPlayer = await dialog.locator("video").elementHandle();
  await btn("下一条").click();
  await dialog.getByRole("heading", { name: "同源预览乙" }).waitFor();
  assert.equal(await firstPlayer.evaluate((video) => video.isConnected), false);
  assert.deepEqual(errors, []);
});
