import assert from "node:assert/strict";
import { MemoryModelSettingsRepository, ModelSettings } from "@picagent/core/model-settings";
import { MemoryPlatformRepository } from "@picagent/core/repositories/memory-platform-repository";
import { fixture } from "./offline-auth-browser-fixture.mjs";
import { watchDesktop } from "./product-viewport.mjs";

export async function checkGuestDraft(t, tool, field, upload, submit) {
  const { page, url, calls, captchaCode } = await fixture(t, {
    modelSettings: new ModelSettings(new MemoryModelSettingsRepository()),
    platformRepository: new MemoryPlatformRepository([{
      code: "amazon", name: "Amazon", marketScope: "overseas", mainImageBackground: "pure_white_required",
      galleryStrategy: "展示细节", textStrategy: "简洁", modelStrategy: "棚拍",
    }]),
  }, "node_modules/.vite-guest-" + tool);
  const desktop = watchDesktop(page);
  const path = "/create/" + tool;
  const button = name => page.getByRole("button", { name, exact: true });
  const image = page.getByAltText("gan65-product.jpg", { exact: true });
  const brief = page.getByLabel(field, { exact: true });
  await page.goto(new URL(path, url).href);
  await page.getByText("预览模式", { exact: true }).waitFor();
  await brief.fill("访客草稿");
  await page.getByLabel(upload, { exact: true }).setInputFiles("apps/web/public/assets/gan65-product.jpg");
  await image.waitFor();
  await button(submit).waitFor();
  await page.reload();
  await image.evaluate(img => img.decode());
  assert.equal(await brief.inputValue(), "访客草稿");
  await desktop.check(tool + " 访客", image, button("生成记录"), button(submit));
  await button(submit).click();
  await page.waitForURL(new URL("/login?next=" + encodeURIComponent(path) + "&reason=action", url).href);
  await page.getByAltText("图形验证码").waitFor();
  await page.getByRole("textbox", { name: "用户名或邮箱" }).fill("admin");
  await page.locator('[name="password"]').fill("woshisheng_666");
  await page.locator('[name="captchaCode"]').fill(captchaCode);
  await button("登录工作台").click();
  await page.waitForURL(new URL(path, url).href);
  await image.evaluate(img => img.decode());
  await button(submit).waitFor();
  assert.equal(await brief.inputValue(), "访客草稿");
  const keys = await page.evaluate(() => Object.keys(localStorage));
  const prefix = tool === "aplus" ? "picagent:aplus:" : "picagent:replica-studio:";
  assert.ok(keys.some(key => key.startsWith(prefix) && key.includes(":user:")));
  assert.ok(!keys.some(key => key.startsWith(prefix) && key.endsWith(":guest")));
  assert.deepEqual(calls.filter(call => call.method !== "GET" && !call.path.startsWith("/api/auth/")), []);
  desktop.stop();
}
