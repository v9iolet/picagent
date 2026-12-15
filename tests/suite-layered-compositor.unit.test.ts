import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { SELLING_POINT_LAYOUTS, type SellingPointLayout } from "@picagent/shared/selling-point-layouts";
import { backgroundPrompt, compositeSuiteLayout, confirmedCopy, designPalette, imageHash } from "@picagent/core/services/suite-layered-compositor";

const layouts: SellingPointLayout[] = SELLING_POINT_LAYOUTS.filter(layout => layout.supportsLayeredComposite);
const canvas = (height: number, background: string) => sharp({ create: { width: 768, height, channels: 3, background } }).png().toBuffer();

test("六类分层版式两种比例实际排版，中英混排无溢出，局部窗取自原图", async () => {
  assert.equal(layouts.length, 6);
  const original = { objectKey: "product", bytes: await canvas(1024, "#f00808") };
  for (const ratio of ["1:1", "3:4"] as const) {
    const base = await canvas(ratio === "1:1" ? 768 : 1024, "#fafafa");
    for (const layout of layouts) {
      const prompt = backgroundPrompt("原图\n上图渲染文案（准确呈现）：旧文案", layout, ratio);
      assert.match(prompt, /heroBox=.*\n.*titleBox.*\n严禁绘制任何营销文字.*原印刷字/);
      assert.doesNotMatch(prompt, /旧文案/);
      const copy = confirmedCopy(["轻巧 Air <Pro> & Max", "Made for 日常", "IP67 防水", "细节 Detail", "快充 60W"], layout)!;
      const design = { ...copy, layoutId: layout.id, layoutVersion: layout.version, ratio, palette: designPalette(undefined),
        baseBackgroundObjectKey: "background", baseBackgroundSha256: imageHash(base) };
      const output = await compositeSuiteLayout(base, design, original);
      assert.deepEqual(output.validation, { noOverflow: true, noEmptySlots: true, safeMargins: true });
      assert.equal((await sharp(output.bytes).metadata()).format, "png");
      assert.notEqual(output.sha256, design.baseBackgroundSha256);
      const changed = await compositeSuiteLayout(base, { ...output.layeredDesign, headline: "全新 NEW" }, original);
      assert.equal(changed.layeredDesign.baseBackgroundSha256, imageHash(base));
      assert.notEqual(changed.sha256, output.sha256);
      if (output.layeredDesign.zoomCrop) {
        const crop = output.layeredDesign.zoomCrop;
        assert.equal(crop.objectKey, "product");
        assert.equal(crop.sha256, imageHash(original.bytes));
        const [x, y, w, h] = layout.variants[ratio].zoomBox!;
        const pixel = await sharp(output.bytes).extract({ left: Math.round((x + w/2) * output.width),
          top: Math.round((y + h/2) * output.height), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
        assert.deepEqual([...pixel], [240, 8, 8]);
      } else assert.doesNotMatch(layout.id, /zoom/);
      assert.equal((await compositeSuiteLayout(base, output.layeredDesign, original)).sha256, output.sha256);
    }
  }
});

test("超长文案、空槽、底图被替换时禁止发布错误图层", async () => {
  const base = await canvas(768, "#fff");
  const design = { layoutId: "ambient_three_icons" as const, layoutVersion: 1, ratio: "1:1", palette: designPalette(undefined),
    headline: "主标题", items: [], baseBackgroundObjectKey: "base", baseBackgroundSha256: imageHash(base) };
  await assert.rejects(compositeSuiteLayout(base, { ...design, items: [{ icon: "check", title: "防".repeat(160) }] }), /text_overflow/);
  await assert.rejects(compositeSuiteLayout(base, { ...design, headline: " " }), /empty_slot/);
  await assert.rejects(compositeSuiteLayout(Buffer.from("changed"), design), /base_hash_mismatch/);
});
