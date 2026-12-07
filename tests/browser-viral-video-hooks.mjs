import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { chromium } from "playwright";
import { createSuiteStudioApp } from "../server/app.js";
import { MemorySuiteRepository } from "../server/repositories/memory-suite-repository.js";
import { randomUUID } from "node:crypto";
import { MemoryViralVideoRepository } from "../server/repositories/memory-viral-video-repository.js";
import { MemoryStorage } from "../server/storage/memory-storage.js";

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
  const app = createSuiteStudioApp({
    viralVideoRepository,
    repository: new MemorySuiteRepository(),
    storage: new MemoryStorage(),
  });
  const vite = await createServer({
    configFile: false,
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
  let clip;
  let uploads = 0;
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
    if (url.pathname.endsWith("/hooks/upload")) {
      uploads++;
      return route.fulfill({ status: 400, json: { error: { message: "意外的上传请求" } } });
    }
    const req = route.request();
    const result = await app.request(req.method(), url.pathname + url.search, { body: req.postDataJSON() });
    return route.fulfill({ status: result.status, json: result.body });
  });
  await page.goto(origin);
  // Generate a tiny local clip in Chromium so the real media element can play and seek.
  clip = Buffer.from(
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext("2d");
      const stream = canvas.captureStream(10);
      const recorder = new MediaRecorder(stream, { mimeType: "video/mp4;codecs=vp9" });
      const parts = [];
      recorder.ondataavailable = (event) => parts.push(event.data);
      const stopped = new Promise((resolve) => (recorder.onstop = resolve));
      recorder.start();
      for (const color of ["red", "blue", "green", "black"]) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 32, 32);
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      recorder.stop();
      await stopped;
      stream.getTracks().forEach((track) => track.stop());
      return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
    }),
  );
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const panel = page.getByRole("region", { name: "开头钩子库" });
  const field = page.getByRole("region", { name: "参考开头钩子" });
  await btn("选择开头钩子").click();
  await btn("视觉冲击").click();
  await panel.getByText("落物定格亮相", { exact: true }).waitFor();
  assert.equal(await panel.locator("article").count(), 2);
  await btn("预览手掌遮镜揭晓").click();
  const dialog = page.getByRole("dialog");
  await btn("下一条").click();
  await dialog.getByRole("heading", { name: "落物定格亮相" }).waitFor();
  await dialog.getByText("使用此开头").click();
  await field.getByText("落物定格亮相", { exact: true }).waitFor();
  await btn("＋ 管理/新增钩子").click();
  const chooser = dialog.getByLabel("选择钩子");
  await chooser.selectOption({ label: "跨页钩子20" });
  assert.equal(await dialog.getByLabel("名称", { exact: true }).inputValue(), "跨页钩子20");
  await chooser.selectOption("");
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
  await btn("关闭").click();
  await btn("全部").click();
  await btn("＋ 管理/新增钩子").click();
  await dialog.getByLabel("名称", { exact: true }).fill("浏览器测试钩子");
  await dialog.getByLabel("镜头手法").fill("跟拍商品亮相。");
  await dialog.getByLabel("视频来源").selectOption("external_url");
  await dialog.getByLabel("视频链接", { exact: true }).fill(mediaUrl);
  await dialog.getByLabel("时长（秒）").fill("3.3333333333333335");
  await btn("保存钩子").click();
  const card = panel.locator("article").filter({ hasText: "浏览器测试钩子" });
  const player = card.locator("video");
  await card.getByText("3.3s", { exact: true }).waitFor();
  assert.equal(await btn("全部").getAttribute("aria-pressed"), "true");
  await card.hover();
  await page.waitForFunction(() => {
    const v = document.querySelector(".hook-card video");
    return v && !v.paused && v.currentTime > 0;
  });
  assert.ok(await player.evaluate((v) => v.muted && v.loop));
  await panel.getByRole("heading").hover();
  await page.waitForFunction(() => document.querySelector(".hook-card video")?.paused);
  await page.getByRole("switch").check();
  await page.waitForFunction(() => {
    const v = document.querySelector(".hook-card video");
    return v && !v.paused && v.currentTime > 0;
  });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForFunction(() => document.querySelector(".hook-card video")?.paused);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() => document.querySelector(".hook-card video")?.paused === false);
  await card.getByText("使用此开头").click();
  await field.getByText("浏览器测试钩子", { exact: true }).waitFor();
  await field.getByText("3.3s", { exact: true }).waitFor();
  await field.getByRole("button", { name: "预览浏览器测试钩子" }).click();
  await page.waitForFunction(() => document.querySelector(".hook-card video")?.paused);
  assert.equal(await dialog.locator("video").evaluate((v) => v.muted), false);
  await btn("关闭").click();
  await btn("＋ 管理/新增钩子").click();
  await dialog.getByLabel("选择钩子").selectOption({ label: "浏览器测试钩子" });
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
