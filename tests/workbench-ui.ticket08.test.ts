import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("BoardPage routes the suite workbench through the compose/gallery surface", async () => {
  const board = await readFile("apps/web/src/pages/BoardPage.tsx", "utf8");
  const workbench = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(board, /return <WorkbenchBoardPage/);
  assert.match(workbench, /创作板/);
  assert.match(workbench, /成品展示板/);
  assert.doesNotMatch(workbench, /group:main|group:detail/);
});

test("compose board connects base inputs to tasks and uses three-lane lineage projection", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(source, /image\.currentBaseVersionId \? `base:\$\{image\.currentBaseVersionId\}` : `input:\$\{image\.id\}`/);
  assert.match(source, /const sourceId = task\.sourceInputImageId \? materialsByInputId\.get\(task\.sourceInputImageId\)\?\.id : undefined/);
  assert.match(source, /if \(sourceId && !task\.sourceLibraryReferenceId\) rawEdges\.push\(\{ id: `\$\{sourceId\}->\$\{id\}`, source: sourceId, target: id/);
  assert.match(source, /computeWorkbenchLanes/);
  assert.match(source, /computeLineageHighlight/);
  assert.match(source, /DeliveryGalleryView/);
  assert.match(source, /BeforeAfterLightbox/);
});

test("task cards apply style override without double-prefixing and expose generation parameters", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(source, /applyStyleOverrideToPrompt/);
  assert.match(source, /modelFor\(task, version\)/);
  assert.match(source, /ratioFor\(task\)/);
  assert.match(source, /sizeFor\(task\)/);
  assert.match(source, /qualityFor\(task\)/);
  assert.match(source, /version\?\.previewUrl/);
});

test("canvas labels use card metadata instead of main/detail group nodes", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(source, /MAIN IMAGE/);
  assert.match(source, /DETAIL IMAGE/);
  assert.match(source, /data-testid="task-stats"/);
  assert.match(source, /data-testid="task-params"/);
});

test("task selection prioritizes prompt details and the template library opens as a modal", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  const modal = await readFile("apps/web/src/components/ui/Modal.tsx", "utf8");
  assert.match(source, /data-testid="effective-prompt"/);
  assert.match(source, /<Modal aria-label="提示词库"/);
  assert.match(modal, /<dialog[\s\S]*?className=\{cn\("fixed inset-0/);
  assert.match(source, /data-testid="canvas" className="[^"]*\bborder\b/);
});

test("image loading wrappers preserve the fixed preview proportions", async () => {
  const board = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  const shared = await readFile("apps/web/src/pages/shared.tsx", "utf8");
  const gallery = await readFile("apps/web/src/components/DeliveryGalleryView.tsx", "utf8");
  assert.match(board, /h-\[220px\] min-h-\[220px\][^\n]+>\s*<ImageWithState/);
  assert.match(shared, /<img className="size-full min-h-0 object-contain"/);
  assert.match(gallery, /size-\[58px\] min-h-\[58px\][\s\S]*?<ImageWithState/);
});

test("thumbnail label styles do not capture ImageWithState wrappers", async () => {
  const gallery = await readFile("apps/web/src/components/DeliveryGalleryView.tsx", "utf8");
  assert.match(gallery, /\[&>em\]:absolute/);
  assert.doesNotMatch(gallery, /\[&_em\]:absolute/);
  assert.match(gallery, /\[&>span:last-child\]:absolute/);
  assert.doesNotMatch(gallery, /\[&_span\]:absolute[^"]*"[^>]*>\s*<ImageWithState/);
});

test("thumbnail strip reserves its row and never exposes a vertical scrollbar", async () => {
  const gallery = await readFile("apps/web/src/components/DeliveryGalleryView.tsx", "utf8");
  assert.match(gallery, /min-h-\[66px\][^"]*group-data-\[device=mobile\]:overflow-x-auto group-data-\[device=mobile\]:overflow-y-hidden/);
});

test("workbench canvas is constrained to the visible workspace", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(source, /<main className="h-auto min-h-0 flex-1 overflow-hidden"/);
  assert.match(source, /<div className="flex min-h-0 min-w-0 flex-col [^"]*overflow-hidden [^"]*">/);
  assert.match(source, /data-testid="canvas" className="[^"]*overflow-hidden/);
});

test("layout saves are serialized and advance the server version between requests", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(source, /const layoutVersionRef = useRef\(0\)/);
  assert.match(source, /const layoutSaveQueue = useRef<Promise<void>>\(Promise\.resolve\(\)\)/);
  assert.match(source, /layoutSaveQueue\.current = layoutSaveQueue\.current\.catch/);
  assert.match(source, /layoutVersion: layoutVersionRef\.current/);
  assert.match(source, /layoutVersionRef\.current = saved\.layoutVersion/);
});

test("generated images open an editor with the image-edit tools", async () => {
  const source = await readFile("apps/web/src/features/image-editor/ImageEditorModal.tsx", "utf8");
  for (const label of ["添加文本", "编辑文字", "局部重绘", "消除笔", "扩图", "AI 改图", "再次生成", "商品还原"]) assert.match(source, new RegExp(label));
  assert.doesNotMatch(source, /画面微调/);
  assert.doesNotMatch(source, /超清/);
  assert.match(source, /ImageEditorModal/);
  assert.match(source, /MaskStroke/);
  assert.match(source, /onMouseDown={startStroke}/);
  assert.match(source, /<summary>原提示词<\/summary>/);
  assert.match(source, /\{\s*tool: activeOperationType,\s*sourceVersionId: version\.id,\s*operationIds:/);
  const modal = await readFile("apps/web/src/components/ui/Modal.tsx", "utf8");
  assert.match(source, /<Modal aria-label="图片编辑器"/);
  assert.match(modal, /fixed inset-0/);
  assert.match(source, /<Stage\s+width=\{frame.width\} height=\{frame.height\}\s+style=\{\{ position: "absolute", left: frame.left, top: frame.top/);
});

test("compose cards expose image editing and use one coherent version selector", async () => {
  const source = await readFile("apps/web/src/pages/WorkbenchBoardPage.tsx", "utf8");
  assert.match(source, /data-testid="edit-image"/);
  assert.match(source, /编辑图片/);
  assert.match(source, /data-testid="current-version"/);
  assert.match(source, /设为当前/);
  assert.match(source, /已是终版/);
  assert.match(source, /选择\$\{task\.title\}版本/);
  const query = await readFile("apps/web/src/features/canvas/canvas-query.ts", "utf8");
  assert.match(query, /editChildRunning/);
  assert.match(source, /模型生成进度[\s\S]*scaleX/);
  assert.match(source, /data-testid="version-actions" className="[^"]*flex flex-wrap/);
  assert.match(source, /data-testid="current-version" className="flex items-center/);
});

test("image editor uses the selected version prompt and operation-specific prompt fields", async () => {
  const source = await readFile("apps/web/src/features/image-editor/ImageEditorModal.tsx", "utf8");
  assert.match(source, /versionGenerationPrompt/);
  assert.match(source, /version\.promptSnapshot/);
  assert.match(source, /添加文字要求/);
  assert.match(source, /文字列表/);
  assert.match(source, /重绘要求/);
  assert.match(source, /清除要求/);
  assert.doesNotMatch(source, /fontFamily|textColor|textEffect/);
});

test("mask-based tools show the limited-selection notice and outpaint uses supported target ratios", async () => {
  const source = await readFile("apps/web/src/features/image-editor/ImageEditorModal.tsx", "utf8");
  assert.match(source, /\["inpaint", "erase", "expand"\]\.includes\(tool\) && <p role="status">当前模型对选区控制有限<\/p>/);
  assert.match(source, /目标比例\s*<select[\s\S]*?outpaintRatios\.map/);
  assert.doesNotMatch(source, /<option value="original">原比例<\/option>/);
  assert.match(source, /<small>原图居中<\/small>/);
});

test("text regions use a dashed Konva transformer and the overlay follows the rendered image frame", async () => {
  const source = await readFile("apps/web/src/features/image-editor/ImageEditorModal.tsx", "utf8");
  assert.match(source, /Transformer/);
  assert.match(source, /borderDash/);
  assert.match(source, /textOperations\.map/);
  assert.match(source, /onClick=\{\(\) => \{[^\n]*switchTool\("add_text", item\)/);
  assert.match(source, /ResizeObserver/);
  assert.match(source, /Stage\s+width=\{frame\.width\} height=\{frame\.height\}/);
  assert.match(source, /maskMode/);
  assert.match(source, /擦除选区/);
  assert.match(source, /KonvaCircle/);
});

test("image editor fills the viewport without clipping its fixed action footer", async () => {
  const editor = await readFile("apps/web/src/features/image-editor/ImageEditorModal.tsx", "utf8");
  assert.match(editor, /h-\[calc\(100dvh-24px\)\][^"]*grid-rows-\[auto_minmax\(0,1fr\)\]/);
  assert.match(editor, /grid min-h-0 grid-cols-\[[^"]*overflow-hidden/);
  for (const panel of ["editor-tools", "editor-options"]) {
    assert.match(editor, new RegExp('data-testid="' + panel + '" className="[^"]*overflow-y-auto'));
  }
  assert.match(editor, /<footer className="sticky bottom-0/);
});

test("套图质检结果在预览下方、卡片操作上方展示", async () => {
  const source = await readFile("apps/web/src/components/suite-studio/BatchResults.tsx", "utf8");
  assert.match(source, /data-type-badge[\s\S]*?已自动纠偏[\s\S]*?可点「重绘」调整[\s\S]*?<ResultCardActions/);
});
