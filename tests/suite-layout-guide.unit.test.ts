import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { SELLING_POINT_LAYOUTS } from "@picagent/shared/selling-point-layouts";
import { imageEditProductInputs } from "@picagent/core/image-editor";
import { generateSuiteLayoutGuide, layoutRenderSettings } from "@picagent/core/services/suite-layout-guide";
import { imageHash } from "@picagent/core/services/suite-layered-compositor";
import { buildSuiteMultiImageRolePrefix } from "@picagent/core/suite-task-prompt";
import { runVisualQcWithRepair } from "@picagent/core/services/visual-qc";

test("15 种几何引导图均为独立灰阶 PNG，复用缓存不受调用方修改影响", async () => {
  const hashes = new Set<string>();
  const covers = await Promise.all(SELLING_POINT_LAYOUTS.map(async layout =>
    imageHash(await readFile(new URL("../apps/web/public" + layout.previewImage, import.meta.url)))));
  for (const layout of SELLING_POINT_LAYOUTS) {
    for (const ratio of ["1:1", "3:4"]) {
      const guide = await generateSuiteLayoutGuide(layout.id, ratio);
      const { bytes, sha256 } = guide;
      assert.equal(guide.mimeType, "image/png");
      assert.equal(guide.layoutVersion, layout.version);
      assert.equal(guide.layoutId, layout.id);
      assert.equal(sha256, imageHash(bytes));
      assert.ok(!covers.includes(sha256));
      const { width, height, format } = await sharp(bytes).metadata();
      assert.equal(format, "png");
      assert.equal(width / height, ratio === "3:4" ? 0.75 : 1);
      const pixels = await sharp(bytes).removeAlpha().raw().toBuffer();
      for (let i = 0; i < pixels.length; i += 3)
        if (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2]) assert.fail("发现彩色像素");
      hashes.add(sha256);
      bytes.fill(0);
      const again = await generateSuiteLayoutGuide(layout.id, ratio === "3:4" ? "4:5" : "16:9");
      assert.equal(again.ratio, ratio);
      assert.equal(imageHash(again.bytes), sha256);
    }
  }
  assert.equal(hashes.size, 30);
});

test("图数上限只降级版式，不占用商品视角，任务设置覆盖环境变量", () => {
  const layout = SELLING_POINT_LAYOUTS.find(item => item.id === "ambient_three_icons")!;
  const provider = { supportsMultipleImages: true, maxReferenceImages: 3, async edit() { throw new Error(); } };
  const before = process.env.SUITE_LAYOUT_RENDER_MODE;
  try {
    delete process.env.SUITE_LAYOUT_RENDER_MODE;
    assert.equal(layoutRenderSettings(layout, undefined, provider, 2).layoutRenderMode, "visual_guide");
    assert.deepEqual(layoutRenderSettings(layout, undefined, provider, 3), { layoutRenderMode: "text_only", layoutGuideDegradedReason: "image_limit" });
    assert.deepEqual(layoutRenderSettings(layout, "layered_composite", { ...provider, supportsMultipleImages: false }, 1),
      { layoutRenderMode: "text_only", layoutGuideDegradedReason: "multi_image_unsupported" });
    process.env.SUITE_LAYOUT_RENDER_MODE = "layered_composite";
    assert.equal(layoutRenderSettings(layout, undefined, provider, 1).layoutRenderMode, "layered_composite");
    assert.equal(layoutRenderSettings(layout, "text_only", provider, 1).layoutRenderMode, "text_only");
    assert.equal(layoutRenderSettings(SELLING_POINT_LAYOUTS[0], undefined, provider, 1).layoutRenderMode, "visual_guide");
  } finally {
    if (before === undefined) delete process.env.SUITE_LAYOUT_RENDER_MODE;
    else process.env.SUITE_LAYOUT_RENDER_MODE = before;
  }
});

test("最后一张仅作构图引导，质检与商品还原只使用三种商品角色", async () => {
  const roles = ["product_primary", "product_detail", "product", "layout_reference"];
  assert.match(buildSuiteMultiImageRolePrefix(roles), /第1张.*第2–3张.*第4张图.*仅约束画面分区与留白.*严禁照抄线框/);
  const images = [...roles, "source", "unknown"].map(role => ({ role, objectKey: role, bytes: Buffer.from(role), mimeType: "image/png" }));
  assert.deepEqual(imageEditProductInputs(images).map(i => i.objectKey), roles.slice(0, 3));
  let seen: string[] = [];
  await runVisualQcWithRepair({
    referenceImages: images, generatedImage: images[0], basePrompt: "test", categoryCode: "feature_benefit",
    async resolveVision() {
      return { model: "fake", async inspectGeneratedImage(input) {
        seen = input.referenceImages.map(i => i.bytes.toString());
        return { issues: [] };
      } };
    },
    async redraw() { throw new Error(); },
  });
  assert.deepEqual(seen, roles.slice(0, 3));
});
