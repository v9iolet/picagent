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
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { mockMixkitMedia } from "./viral-hook-media-fixture.mjs";

test("分类、预览播放、引用、弹窗管理和清空槽位", async (t) => {
  const viralVideoRepository = new MemoryViralVideoRepository();
  const [base] = await viralVideoRepository.listHooks("all", null, 1);
  // Simulate an administrator emptying two categories.
  for (const category of ["painpoint_strike", "product_closeup"]) {
    for (const hook of await viralVideoRepository.listHooks(category, null, 50)) {
      await viralVideoRepository.deleteHook(hook.id);
    }
  }
  for (let i = 1; i <= 27; i++) {
    await viralVideoRepository.createHook({
      ...base,
      id: randomUUID(),
      name: "跨页钩子" + i,
      categoryCode: "talking_hook",
      languages: ["en"],
      speechMode: "voiceover",
      productCategories: ["饮具"],
      sortOrder: 100 + i,
    });
  }
  const clip = await readFile(new URL("./fixtures/viral-video-vertical.mp4", import.meta.url));
  const app = createSuiteStudioApp({
    viralVideoRepository,
    repository: new MemorySuiteRepository(),
    storage: new MemoryStorage(),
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
  await mockMixkitMedia(page, clip);
  await page.goto(origin);
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const panel = page.getByRole("region", { name: "开头钩子库" });
  const field = page.getByRole("region", { name: "参考开头钩子" });
  await btn("选择开头钩子").click();
  const categories = panel.getByRole("group", { name: "钩子分类" });
  assert.deepEqual(await categories.getByRole("button").allTextContents(),
    ["全部", "视觉冲击", "痛点直击", "悬念揭示", "情绪口播", "转场卡点", "质感特写"]);
  assert.equal(await panel.getByRole("combobox").count(), 0);
  assert.equal(await panel.getByRole("searchbox").count(), 0);
  assert.equal(await panel.getByRole("switch").count(), 1);
  assert.ok(await panel.getByRole("switch", { name: "自动播放" }).isVisible());
  assert.equal(await btn("清空筛选").count(), 0);
  for (const label of ["痛点直击", "质感特写"]) {
    await btn(label).click();
    await panel.getByRole("status").filter({ hasText: "该分类暂无内置钩子，可通过「管理/新增钩子」上传自己的钩子。" }).waitFor();
    assert.equal(await panel.getByRole("article").count(), 0);
    assert.equal(await panel.getByRole("alert").count(), 0);
    assert.ok(await btn("＋ 管理/新增钩子").isEnabled());
    assert.equal(await btn(label).getAttribute("aria-pressed"), "true");
    if (process.env.VIDEO_SCREENSHOTS) {
      await page.screenshot({ path: process.env.VIDEO_SCREENSHOTS + "/" + label + ".png", animations: "disabled" });
    }
  }
  await btn("视觉冲击").click();
  const nextName = "鲜榨果汁倾泻亮相";
  await panel.getByText(nextName, { exact: true }).waitFor();
  assert.equal(await panel.getByRole("article").count(), 3);
  await btn("预览冰杯倾倒气泡冲击").click();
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
  await dialog.getByText("钩子标注（选填）").click();
  assert.ok(await dialog.getByLabel("适用品类").isDisabled());
  assert.ok(await dialog.getByRole("checkbox", { name: "英语" }).isDisabled());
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
  await dialog.getByText("钩子标注（选填）").click();
  await choose("出镜口播", "口播模式");
  await choose("1:1", "画面比例");
  await dialog.getByLabel("适用品类").fill("饮具，厨具");
  await dialog.getByLabel("手法标签").fill("反转、遮挡");
  await dialog.getByLabel("所需商品特征").fill("透明");
  await dialog.getByRole("checkbox", { name: "中文" }).check();
  await dialog.getByRole("checkbox", { name: "中国" }).check();
  await dialog.getByRole("checkbox", { name: "产品演示" }).check();
  const reveal = dialog.getByLabel("揭晓时刻（秒）");
  await reveal.fill("16");
  await dialog.getByText("钩子标注（选填）").click();
  assert.ok(await reveal.isHidden());
  await btn("保存钩子").click();
  assert.ok(await reveal.isVisible());
  assert.ok(await reveal.evaluate(input => input === document.activeElement && input.validity.rangeOverflow));
  await reveal.fill("4");
  await btn("保存钩子").click();
  await dialog.getByRole("alert").filter({ hasText: "揭晓时刻不能超过钩子视频时长" }).waitFor();
  await reveal.fill("1.235");
  await btn("保存钩子").click();
  const card = panel.getByRole("article").filter({ hasText: "浏览器测试钩子" });
  const player = card.locator("video");
  await card.getByText("3.3s", { exact: true }).waitFor();
  await card.getByText("出镜口播", { exact: true }).waitFor();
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
  for (const text of ["跟拍商品亮相。", "饮具、厨具", "反转、遮挡", "1.235 秒", "出镜口播 · 中文"])
    await dialog.getByText(text, { exact: true }).waitFor();
  await btn("关闭").click();
  await page.getByRole("switch").uncheck();
  await btn("情绪口播").click();
  const more = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === "/api/viral-video/hooks" && url.searchParams.has("cursor");
  });
  await btn("加载更多").click();
  const params = new URL((await more).url()).searchParams;
  assert.equal(params.get("category"), "talking_hook");
  assert.deepEqual([...params.keys()].sort(), ["category", "cursor"]);
  await panel.getByText("跨页钩子27", { exact: true }).waitFor();
  assert.equal(await panel.getByRole("article").count(), 30);
  await btn("全部").click();
  await card.getByText("已引用", { exact: true }).waitFor();
  assert.equal(await card.getAttribute("data-selected"), "true");
  await btn("加载更多").waitFor();
  await btn("＋ 管理/新增钩子").click();
  await choose("浏览器测试钩子");
  await dialog.getByText("钩子标注（选填）").click();
  assert.equal(await dialog.getByLabel("画面比例").innerText(), "1:1");
  assert.equal(await dialog.getByLabel("所需商品特征").inputValue(), "透明");
  for (const name of ["中文", "中国", "产品演示"])
    assert.ok(await dialog.getByRole("checkbox", { name }).isChecked());
  await reveal.fill("");
  await dialog.getByLabel("适用品类").fill("");
  await btn("保存钩子").click();
  await field.getByRole("button", { name: "预览浏览器测试钩子" }).click();
  await dialog.getByText("未标注", { exact: true }).nth(1).waitFor();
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
  await panel.getByRole("article").filter({ hasText: "同源预览甲" }).getByText("4.0s", { exact: true }).waitFor();
  await btn("预览同源预览甲").click();
  const firstPlayer = await dialog.locator("video").elementHandle();
  await btn("下一条").click();
  await dialog.getByRole("heading", { name: "同源预览乙" }).waitFor();
  assert.equal(await firstPlayer.evaluate((video) => video.isConnected), false);
  assert.deepEqual(errors, []);
});
