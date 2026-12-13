import assert from "node:assert/strict";
import test from "node:test";
import { createSuiteStudioApp } from "@picagent/api/app";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import { parsePromptMarkdown } from "@picagent/core/prompt-library";
import type { LibraryResource } from "@picagent/core/types";

const now = "2026-08-24T00:00:00.000Z";

test("template lifecycle supports copy, draft edit, publish and retire", async () => {
  const prompts = new MemoryPromptRepository();
  const [draft] = await prompts.importRecords(parsePromptMarkdown("### 计划模板\n\n```plain\n保持商品事实。\n```", "lifecycle.md"));
  await prompts.publishVersion(draft.templateVersionId);
  const api = createSuiteStudioApp({ repository: new MemorySuiteRepository(), storage: new MemoryStorage(), promptRepository: prompts });
  const copied = await api.request("POST", `/api/prompt-templates/${draft.templateVersionId}/copy`, { headers: { "idempotency-key": "copy" } });
  assert.equal(copied.status, 201);
  const copiedId = (copied.body as any).data.templateVersionId;
  const updated = await api.request("PATCH", `/api/prompt-templates/${copiedId}`, { body: { body: "新的规则。" } });
  assert.equal(updated.status, 200);
  assert.equal((updated.body as any).data.body, "新的规则。");
  const published = await api.request("POST", `/api/prompt-templates/${copiedId}/publish`, { headers: { "idempotency-key": "publish" } });
  assert.equal(published.status, 200);
  const retired = await api.request("POST", `/api/prompt-templates/${copiedId}/retire`, { headers: { "idempotency-key": "retire" } });
  assert.equal(retired.status, 200);
  const runtime = await api.request("GET", `/api/prompt-templates?stage=plan`);
  assert.equal(runtime.status, 200);
  assert.equal((runtime.body as any).data.length, 0);
});

test("draft image resources cannot be referenced until published", async () => {
  const suites = new MemorySuiteRepository();
  const library = new MemoryLibraryRepository();
  const suite = await suites.createSuite("资产状态");
  const asset: LibraryResource = { id: "reverse:asset-1", resourceType: "reverse_reference_asset", title: "爆品结构", summary: "冷静科技感", mimeType: "image/png", previewUrl: null, suiteId: suite.id, taskId: null, imageVersionId: null, baseVersionId: null, templateVersionId: null, resourceVersionId: "asset-1", stage: "task_image", source: { objectKey: "reverse/asset-1.png" }, status: "draft", promptSnapshot: { prompt: "保留构图结构" }, createdAt: now, updatedAt: now };
  library.addResource(asset);
  const api = createSuiteStudioApp({ repository: suites, storage: new MemoryStorage(), libraryRepository: library });
  const blocked = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "draft" }, body: { resourceId: asset.id, targetType: "plan", targetId: "plan-1" } });
  assert.equal(blocked.status, 409);
  assert.equal((blocked.body as any).error.code, "LIBRARY_RESOURCE_NOT_PUBLISHED");
  await library.setResourceStatus(asset.id, "published");
  const allowed = await api.request("POST", `/api/suites/${suite.id}/library/references`, { headers: { "idempotency-key": "published" }, body: { resourceId: asset.id, targetType: "plan", targetId: "plan-1" } });
  assert.equal(allowed.status, 201);
});
