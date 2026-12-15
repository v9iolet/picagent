// Offline: pnpm exec tsx --conditions=development scripts/suite-layout-benchmark.mts
// Paid: add --live product-a.png product-b.png, with LAYOUT_BENCHMARK_BASE_URL,
// LAYOUT_BENCHMARK_API_KEY and LAYOUT_BENCHMARK_MODEL. Live outputs go to a fresh temp directory.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { SELLING_POINT_LAYOUTS } from "@picagent/shared/selling-point-layouts";
import { GptImageProvider } from "@picagent/core/providers/gpt-image-provider";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { createStudioServices } from "@picagent/core/services/studio-services";
import { imageHash, type LayeredDesign } from "@picagent/core/services/suite-layered-compositor";
import { generateSuiteLayoutGuide } from "@picagent/core/services/suite-layout-guide";
import { recompositeTaskText } from "@picagent/core/services/suite-layout-tasks";
import type { ImageProvider } from "@picagent/core/types";

const args = process.argv.slice(2);
const live = args[0] === "--live";
assert.ok(!args.length || (live && args.length === 3), "Use --live product-a.png product-b.png for 36 paid samples");
process.env.MODEL_ARCHIVE_MODE = "off";
const { LAYOUT_BENCHMARK_BASE_URL: url, LAYOUT_BENCHMARK_API_KEY: token, LAYOUT_BENCHMARK_MODEL: model } = process.env;
if (live) assert.ok(url && token && model, "Missing live channel settings");
const channel = live ? new GptImageProvider(url!, token!) : undefined;
const out = live ? await mkdtemp(join(tmpdir(), "suite-layout-")) : null;
const covers = new Set(await Promise.all(SELLING_POINT_LAYOUTS.map(async layout =>
  imageHash(await readFile(new URL("../apps/web/public" + layout.previewImage, import.meta.url))))));
const products = await Promise.all([0, 1].map(async index => {
  const raw = live ? await readFile(args[index + 1]) : Buffer.from(
    `<svg width="768" height="768" xmlns="http://www.w3.org/2000/svg"><rect width="768" height="768" fill="#f5f5f3"/>`
    + (index ? '<rect x="280" y="135" width="208" height="480" rx="46" fill="#78624c"/>' :
      '<circle cx="384" cy="384" r="215" fill="#487886"/>') + "</svg>");
  assert.ok(!covers.has(imageHash(raw)), "Preview image cannot be a product input");
  return sharp(raw).rotate().png().toBuffer();
}));
assert.notEqual(imageHash(products[0]), imageHash(products[1]));
const modes = { A: "text_only", B: "visual_guide", C: "layered_composite" } as const;
const layouts = ["ambient_three_icons", "left_pills_right_hero", "scene_circle_zoom"] as const;
const hashes = new Map<string, string>();
let calls = 0, edits = 0;
const rows = [
  `# 套图版式对比（${live ? "真实渠道" : "离线模拟"}）`,
  "", "| 商品 | 版式 | 路线 | 轮次 | 输入张数 | 引导 SHA-256 前缀 | 改字耗时 ms | 输出 SHA-256 前缀 |",
  "|---|---|---|---|---|---|---|---|",
];
for (const [index, product] of products.entries()) {
  for (const layoutId of layouts) {
    const guide = await generateSuiteLayoutGuide(layoutId, "1:1");
    for (const [route, renderMode] of Object.entries(modes)) {
      for (const repeat of [1, 2]) {
        const repository = new MemorySuiteRepository(), storage = new MemoryStorage(), taskRepository = new MemoryTaskRepository();
        const suite = await repository.createSuite("版式评测");
        const id = randomUUID(), key = `suites/${suite.id}/inputs/${id}/original`;
        const { width, height } = await sharp(product).metadata();
        await storage.put({ key, bytes: product, contentType: "image/png" });
        await repository.createInputImage({
          id, suiteId: suite.id, ordinal: 1, originalObjectKey: key, thumbnailObjectKey: key, width, height,
          sha256: imageHash(product), mimeType: "image/png", originalFilename: "product.png",
          currentBaseVersionId: null, createdAt: new Date().toISOString(),
        });
        const { task } = await taskRepository.createCustomTask({
          suiteId: suite.id, imageType: "detail", planSnapshotId: null, sourceInputImageId: id,
          title: "商品设计", purpose: "版式测试", promptDraft: "展示实物",
          generationParams: { ratio: "1:1", quality: "high", textContent: ["设计细节", "外观", "轮廓", "质感"] },
        });
        let sent = 0;
        const before = calls;
        const provider: ImageProvider = { supportsMultipleImages: true, async edit(request) {
          assert.equal(calls++, before, "Unexpected retry");
          assert.doesNotMatch(request.prompt, /\.webp|\/suite\/layouts\//);
          const images = request.images!;
          sent = images.length;
          assert.deepEqual(images.map(i => i.role), route === "A" ? ["product"] : ["product", "layout_reference"]);
          assert.deepEqual(images[0].bytes, product);
          for (const image of images) assert.ok(!covers.has(imageHash(image.bytes)));
          if (route !== "A") {
            const hash = imageHash(images[1].bytes);
            assert.equal(hash, guide.sha256);
            assert.equal(hash, hashes.get(layoutId) ?? hash);
            hashes.set(layoutId, hash);
          }
          if (route === "C") assert.match(request.prompt, /严禁绘制任何营销文字/);
          if (channel) return channel.edit({ ...request, model: model! });
          return { bytes: product, mimeType: "image/png" };
        } };
        const deps = { repository, storage, taskRepository, provider };
        const services = createStudioServices(deps);
        await services.createTaskBatch(suite.id, [task], "single", randomUUID(), {
          relayout: { layoutId, renderMode }, redrawMode: "from_original",
        });
        await services.queue.close();
        const { versions: [version], attempts } = await taskRepository.listTaskVersions(task.id);
        assert.ok(version, attempts[0]?.errorCode ?? "No generated version");
        assert.equal(version.contextSnapshot.layoutRenderMode, renderMode);
        let elapsed = "—";
        if (route === "C") {
          const design = version.contextSnapshot.layeredDesign as LayeredDesign;
          assert.ok(design, String(version.contextSnapshot.layeredFallbackReason));
          const start = performance.now();
          const changed = await recompositeTaskText(deps, task, { headline: "商品细节" });
          elapsed = (performance.now() - start).toFixed(1);
          const updated = changed.contextSnapshot.layeredDesign as LayeredDesign;
          assert.equal(updated.baseBackgroundSha256, design.baseBackgroundSha256);
          assert.equal(updated.baseBackgroundObjectKey, design.baseBackgroundObjectKey);
          assert.equal(imageHash((await storage.get(updated.baseBackgroundObjectKey))!.bytes), design.baseBackgroundSha256);
          assert.notEqual(changed.sha256, version.sha256);
          edits++;
        }
        assert.equal(calls, before + 1);
        const name = `${index + 1}-${layoutId}-${route}-${repeat}.png`;
        if (out) await writeFile(join(out, name), (await storage.get(version.objectKey))!.bytes);
        rows.push(`| ${index + 1} | ${layoutId} | ${route} | ${repeat} | ${sent} | ${route === "A" ? "—" : guide.sha256.slice(0, 12)} | ${elapsed} | ${version.sha256.slice(0, 12)} |`);
      }
    }
  }
}
assert.equal(calls, 36);
assert.equal(edits, 12);
rows.push("", `A 纯文字，B 几何引导，C 引导与分层合成。共 ${calls} 张，封面发送 0 张，${hashes.size} 种引导哈希稳定，${edits} 次改字均保持底图哈希且未调用生图模型。`);
if (out) {
  rows.push("", `样图目录 \`${out}\``);
  await writeFile(join(out, "summary.md"), rows.join("\n"));
}
console.log(rows.join("\n"));
