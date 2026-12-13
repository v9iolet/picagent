import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { parsePromptMarkdown } from "@picagent/core/prompt-library";
import type { LibraryResource } from "@picagent/core/types";

const now = "2026-08-24T00:00:00.000Z";
function resource(overrides: Partial<LibraryResource> = {}): LibraryResource {
  return { id: "prompt:plan-v1", resourceType: "prompt_template", title: "计划模板", summary: "保留商品事实", mimeType: null, previewUrl: null, suiteId: null, taskId: null, imageVersionId: null, baseVersionId: null, templateVersionId: "plan-v1", resourceVersionId: "plan-v1", stage: "plan", source: { code: "test.plan", versionNo: 1, body: "冻结正文" }, createdAt: now, updatedAt: now, ...overrides };
}

async function fixture() {
  const suites = new MemorySuiteRepository(); const library = new MemoryLibraryRepository(); const storage = new MemoryStorage();
  const suite = await suites.createSuite("资源库契约");
  library.addResource(resource());
  library.addResource(resource({ id: "prompt:task-v1", title: "单卡模板", templateVersionId: "task-v1", resourceVersionId: "task-v1", stage: "task_image" }));
  library.addResource(resource({ id: "input:image-1", resourceType: "input_image", title: "鼠标原图", summary: "商品实拍", suiteId: suite.id, templateVersionId: null, resourceVersionId: "image-1", stage: null, source: { objectKey: "input/image-1" }, previewUrl: "/api/library/resources/input:image-1/preview", status: "published" }));
  library.addResource(resource({ id: "base:image-1", resourceType: "base_image", title: "白底底图 · 版本 1", summary: "鼠标白底图", suiteId: suite.id, baseVersionId: "base-1", templateVersionId: null, resourceVersionId: "base-1", stage: null, source: { objectKey: "base/image-1" }, previewUrl: "/api/library/resources/base:image-1/preview", status: "published" }));
  await storage.put({ key: "input/image-1", bytes: Buffer.from("preview"), contentType: "image/png" });
  await storage.put({ key: "base/image-1", bytes: Buffer.from("base-preview"), contentType: "image/png" });
  const api = createSuiteStudioApp({ repository: suites, storage, libraryRepository: library });
  return { api, suite, library };
}

test("resource listing filters published stage resources and excludes input_image from library listings", async () => {
  const { api } = await fixture();
  const plan = await api.request("GET", "/api/library/resources?resourceType=prompt_template&stage=plan");
  assert.equal(plan.status, 200); assert.equal((plan.body as any).data.items.length, 1); assert.equal((plan.body as any).data.items[0].templateVersionId, "plan-v1");
  const task = await api.request("GET", "/api/library/resources?stage=task_image");
  assert.equal((task.body as any).data.items[0].resourceType, "prompt_template");
  const images = await api.request("GET", "/api/library/resources?scope=image");
  assert.equal(images.status, 200);
  assert.deepEqual((images.body as any).data.items.map((item: any) => item.id), ["base:image-1"]);
  const inputs = await api.request("GET", "/api/library/resources?resourceType=input_image");
  assert.equal(inputs.status, 200);
  assert.deepEqual((inputs.body as any).data.items, []);
  const invalid = await api.request("GET", "/api/library/resources?stage=unknown");
  assert.equal(invalid.status, 400); assert.equal((invalid.body as any).error.code, "INVALID_PROMPT_STAGE");
});

test("resource detail and preview stay behind the API proxy including historical input_image read-only resolution", async () => {
  const { api } = await fixture();
  const detail = await api.request("GET", "/api/library/resources/input:image-1");
  assert.equal(detail.status, 200); assert.equal((detail.body as any).data.source.objectKey, "input/image-1");
  const preview = await api.previewLibraryResource("input:image-1");
  assert.equal(preview.status, 200); assert.equal(preview.headers?.["content-type"], "image/png"); assert.deepEqual(preview.raw, Buffer.from("preview"));
});

test("plan and task references enforce stage, reject input_image, freeze a base_image version snapshot, and are idempotent", async () => {
  const { api, suite } = await fixture();
  const missing = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "missing" }, body: { resourceId: "prompt:task-v1", targetType: "plan", targetId: "draft" } });
  assert.equal(missing.status, 409); assert.equal((missing.body as any).error.code, "LIBRARY_STAGE_MISMATCH");

  const first = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "ref-plan" }, body: { resourceId: "prompt:plan-v1", targetType: "plan", targetId: "draft" } });
  assert.equal(first.status, 201);

  const rejectedInput = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "ref-input" }, body: { resourceId: "input:image-1", targetType: "task", targetId: "task-1" } });
  assert.equal(rejectedInput.status, 403); assert.equal((rejectedInput.body as any).error.code, "LIBRARY_RESOURCE_FORBIDDEN");

  const base = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "ref-base" }, body: { resourceId: "base:image-1", targetType: "task", targetId: "task-1" } });
  assert.equal(base.status, 201); assert.equal((base.body as any).data.resourceVersionId, "base-1");
  const duplicate = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "ref-base" }, body: { resourceId: "base:image-1", targetType: "task", targetId: "task-1" } });
  assert.equal(duplicate.status, 200); assert.equal((duplicate.body as any).data.id, (base.body as any).data.id);
  const restored = await api.request("GET", `/api/suites/${suite.id}/library/references?targetType=task&targetId=task-1`);
  assert.equal((restored.body as any).data.length, 1); assert.equal((restored.body as any).data[0].snapshot.resourceVersionId, "base-1");
});

test("archiving a reference keeps the immutable audit row but removes it from active restore", async () => {
  const { api, suite } = await fixture();
  const created = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "ref-archive" }, body: { resourceId: "base:image-1", targetType: "task", targetId: "task-1" } });
  const archived = await api.request("DELETE", `/api/suites/${suite.id}/library/references/${created.body.data.id}`);
  assert.equal(archived.status, 200); assert.ok((archived.body as any).data.archivedAt);
  const active = await api.request("GET", `/api/suites/${suite.id}/library/references?targetType=task&targetId=task-1`);
  assert.deepEqual((active.body as any).data, []);
});

test("template copy endpoint returns only a published template from the requested stage", async () => {
  const prompts = new MemoryPromptRepository();
  const [draft] = await prompts.importRecords(parsePromptMarkdown("### 计划模板\n\n```plain\n保持商品事实。\n```", "copy.md"));
  await prompts.publishVersion(draft.templateVersionId);
  const api = createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), promptRepository: prompts });
  const copied = await api.request("GET", `/api/prompt-templates/${draft.templateVersionId}/copy?stage=plan`);
  assert.equal(copied.status, 200); assert.equal((copied.body as any).data.body, "保持商品事实。");
  const mismatch = await api.request("GET", `/api/prompt-templates/${draft.templateVersionId}/copy?stage=task_image`);
  assert.equal(mismatch.status, 404); assert.equal((mismatch.body as any).error.code, "PROMPT_TEMPLATE_NOT_FOUND");
});

test("workbench exposes separate image assets and prompt templates navigation pages", async () => {
  const shell = await readFile(new URL("../apps/web/src/components/AppShell.tsx", import.meta.url), "utf8");
  const imagesPage = await readFile(new URL("../apps/web/src/pages/ImageAssetsPage.tsx", import.meta.url), "utf8");
  const templatesPage = await readFile(new URL("../apps/web/src/pages/PromptTemplatesPage.tsx", import.meta.url), "utf8");
  assert.match(shell, /图片库/);
  assert.match(shell, /\/assets/);
  assert.match(shell, /模板库/);
  assert.match(shell, /\/templates/);
  assert.match(imagesPage, /图片资产/);
  assert.match(imagesPage, /listLibraryResources/);
  assert.match(imagesPage, /process_image/);
  assert.match(imagesPage, /全部生成图/);
  assert.doesNotMatch(imagesPage, /商品实拍原图/);
  assert.match(templatesPage, /提示词模板/);
  assert.match(templatesPage, /listLibraryResources/);
  assert.match(templatesPage, /base_refine/);
  assert.match(templatesPage, /plan/);
  assert.match(templatesPage, /task_image/);
});
