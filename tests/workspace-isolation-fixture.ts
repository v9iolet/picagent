import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import type { Pool } from "pg";
import { createSuiteStudioApp, type AppResponse } from "@picagent/api/app";
import { hashPassword } from "@picagent/core/auth/password";
import { resolveRequestActor, runWithRequestActor } from "@picagent/core/auth/request-actor";
import { MemoryImageEditorRepository, type ImageEditorRepository } from "@picagent/core/image-editor";
import { PostgresImageEditorRepository } from "@picagent/core/repositories/postgres-image-editor-repository";
import { MemoryProductOnboardingRepository, PostgresProductOnboardingRepository, PRODUCT_ONBOARDING_SCHEMA_VERSION } from "@picagent/core/product-onboarding/index";
import { PostgresAuthRepository } from "@picagent/core/repositories/postgres-auth-repository";
import { MemoryLibraryRepository } from "@picagent/core/repositories/memory-library-repository";
import { PostgresLibraryRepository } from "@picagent/core/repositories/postgres-library-repository";
import { MemoryProductCardRepository } from "@picagent/core/repositories/memory-product-card-repository";
import { PostgresProductCardRepository } from "@picagent/core/repositories/postgres-product-card-repository";
import { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import { PostgresSuiteRepository } from "@picagent/core/repositories/postgres-suite-repository";
import { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import { PostgresTaskRepository } from "@picagent/core/repositories/postgres-task-repository";
import { MemoryPromptRepository } from "@picagent/core/repositories/memory-prompt-repository";
import { PostgresPromptRepository } from "@picagent/core/repositories/postgres-prompt-repository";
import { parseNormalizedPromptMarkdown } from "@picagent/core/prompt-library";
import { MemoryStorage } from "@picagent/core/storage/memory-storage";
import type { LibraryResource, SuiteRepository, TaskRepository } from "@picagent/core/types";
import { emptyProductCardFields, type ProductCard } from "@picagent/shared/product-card";
import type { ProductOnboardingSession } from "@picagent/shared/product-onboarding";
import { createRoleSessions } from "./role-sessions-fixture.js";

function data<T>(res: AppResponse, status = 200): T {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.ok("data" in res.body);
  return res.body.data as T;
}

export async function seedVersions(suiteId: string, suites: SuiteRepository, tasks: TaskRepository, editor: ImageEditorRepository, storage: MemoryStorage, templateId: string) {
  const now = new Date().toISOString();
  const image = { width: 8, height: 8, mimeType: "image/png" as const, sha256: "a".repeat(64) };
  const inputId = randomUUID();
  const baseId = randomUUID();
  const attemptId = randomUUID();
  const prefix = `suites/${suiteId}/inputs/${inputId}`;
  await suites.createInputImage({ ...image, id: inputId, suiteId, ordinal: 1, originalObjectKey: prefix + "/original",
    thumbnailObjectKey: prefix + "/thumbnail", originalFilename: "参考.png", currentBaseVersionId: null, createdAt: now });
  await suites.beginBaseGeneration({ id: attemptId, inputImageId: inputId, suiteId, baseVersionId: baseId, idempotencyKey: randomUUID(),
    model: "test", endpoint: "/v1/images/edits", prompt: "白底", promptTemplateVersionId: templateId, dynamicInput: {},
    size: "1K", quality: "medium", n: 1, responseFormat: "b64_json", createdAt: now });
  await suites.completeBaseGeneration({ ...image, attemptId, objectKey: prefix + "/base/" + baseId + "/final.png", completedAt: now });
  const { task } = await tasks.createCustomTask({ suiteId, planSnapshotId: null, imageType: "main", title: "主图", purpose: "展示",
    promptDraft: "主图", sourceInputImageId: inputId, generationParams: {} });
  const batchId = randomUUID(), slotId = randomUUID(), taskAttemptId = randomUUID();
  await tasks.beginBatch({
    batch: { id: batchId, suiteId, kind: "single", requestedCount: 1, taskIds: [task.id], status: "running",
      idempotencyKey: randomUUID(), createdAt: now, startedAt: now, finishedAt: null },
    slots: [{ id: slotId, batchId, taskId: task.id, slotOrdinal: 1, retryOfSlotId: null, status: "generating",
      selectedVersionId: null, createdAt: now, completedAt: null }],
    attempts: [{ id: taskAttemptId, slotId, attemptNo: 1, provider: "fake", model: "fake", endpoint: "/v1/images/edits", requestSummary: {},
      promptSnapshot: {}, promptSha256: image.sha256, contextSnapshot: {}, sourceKind: "original", sourceObjectKey: prefix + "/original",
      sourceInputImageId: inputId, sourceBaseVersionId: null, status: "running", errorCode: null, errorMessage: null,
      externalRequestId: null, startedAt: now, finishedAt: null }],
  });
  const { version } = await tasks.completeAttempt({ ...image, attemptId: taskAttemptId, slotId, taskId: task.id,
    objectKey: prefix + "/task", processObjectKeys: [prefix + "/process"], completedAt: now });
  const lineage = { sourceCardId: task.id, sourceVersionId: version.id, parentVersionId: version.id };
  const childId = randomUUID(), snapshotId = randomUUID(), editAttemptId = randomUUID();
  const provider = { name: "fake", version: "fake", capabilitiesVersion: "v1" };
  await editor.submit({ idempotencyKey: randomUUID(),
    snapshot: { ...lineage, id: snapshotId, createdAt: now, schemaVersion: "image-edit-snapshot-v1", summary: "编辑", sourcePrompt: "主图", operations: [], provider },
    childTask: { ...lineage, id: childId, snapshotId, summary: "编辑", status: "generating", currentVersionId: null, finalVersionId: null,
      errorCode: null, errorMessage: null, createdAt: now, updatedAt: now },
    attempt: { id: editAttemptId, childTaskId: childId, snapshotId, attemptNo: 1, status: "generating",
      command: { type: "add_text", sourceVersionId: version.id, prompt: "修改", operations: [] }, provider,
      errorCode: null, errorMessage: null, createdAt: now, completedAt: null },
  });
  const edit = await editor.completeAttempt({ ...image, attemptId: editAttemptId, objectKey: prefix + "/edit", completedAt: now });
  for (const suffix of ["original", "base/" + baseId + "/final.png", "task", "process", "edit"]) {
    await storage.put({ key: prefix + "/" + suffix, contentType: image.mimeType, bytes: Buffer.from(suiteId) });
  }
  return { taskId: task.id, inputId, childId, batchId, versionId: version.id, editId: edit.version.id, editAttemptId, objectKey: prefix + "/original", baseId: "base:" + baseId,
    ids: ["base:" + baseId, "task-version:" + version.id, "process:" + version.id + ":0", "edit-version:" + edit.version.id] };
}

export async function exerciseWorkspaceIsolation(pool?: Pool) {
  const { service, repo, login, admin, reader } = await createRoleSessions(pool ? new PostgresAuthRepository(pool) : undefined);
  await repo.createUser("second", null, "second@example.org", hashPassword("fixture-password"), new Date());
  const users = [reader, await login("second"), admin];
  const repository = pool ? new PostgresSuiteRepository(pool) : new MemorySuiteRepository();
  const taskRepository = pool ? new PostgresTaskRepository(pool) : new MemoryTaskRepository();
  const editor = pool ? new PostgresImageEditorRepository(pool) : new MemoryImageEditorRepository();
  const libraryRepository = pool ? new PostgresLibraryRepository(pool) : new MemoryLibraryRepository({ imageEditorRepository: editor });
  const promptRepository = pool ? new PostgresPromptRepository(pool) : new MemoryPromptRepository();
  if (!pool) {
    const path = "prompt/normalized/product-onboarding.md";
    const [template] = await promptRepository.importRecords([parseNormalizedPromptMarkdown(await readFile(new URL("../" + path, import.meta.url), "utf8"), path)]);
    await promptRepository.publishVersion(template.templateVersionId);
  }
  const [template] = await promptRepository.listPublished("product_onboarding");
  const storage = new MemoryStorage();
  const fields = { ...emptyProductCardFields(), name: "杯子", sellingPoints: ["轻便"], specifications: "500ml",
    materialsCraft: "不锈钢", audienceScenarios: "户外", packageContents: "杯子 ×1" };
  const app = createSuiteStudioApp({ authService: service, repository, taskRepository, libraryRepository, storage, promptRepository,
    productCardRepository: pool ? new PostgresProductCardRepository(pool) : new MemoryProductCardRepository(),
    productOnboardingRepository: pool ? new PostgresProductOnboardingRepository(pool) : new MemoryProductOnboardingRepository(),
    llmClient: { isFake: true, provider: "mock", model: "mock", async generatePlan() { assert.fail(); },
      async generateProductOnboarding() { return { schemaVersion: PRODUCT_ONBOARDING_SCHEMA_VERSION, reply: "已建档", draftCard: fields, missingRequiredFields: [] }; } },
  });
  const sessions = "/api/product-onboarding/sessions", cards = "/api/product-cards", resources = "/api/library/resources";
  const reversePath = "/api/library/reverse-reference-assets";
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fafafa" } }).png().toBuffer();
  const supplierImages = [{ filename: "参考.png", mimeType: "image/png", bytesBase64: png.toString("base64") }];
  const workspaces = [];
  for (const headers of users) {
    const request = (method: string, path: string, body?: unknown) => app.request(method, path, { headers: { ...headers, "idempotency-key": randomUUID() }, body });
    const { id: suiteId } = data<{ id: string }>(await request("POST", "/api/suites", { name: "我的画布" }), 201);
    const actor = await resolveRequestActor(service, headers);
    const versions = await runWithRequestActor(actor, () => seedVersions(suiteId, repository, taskRepository, editor, storage, template.templateVersionId));
    const reverseBody = { objectKey: versions.objectKey, title: "反推", mimeType: "image/png", promptSnapshot: {} };
    const reverse = data<LibraryResource>(await request("POST", reversePath, reverseBody), 201);
    const session = data<ProductOnboardingSession>(await request("POST", sessions, { message: "新品", supplierImages }), 201);
    const card = data<ProductCard>(await request("POST", cards, { ...fields, sellingPoints: ["双层"], supplierImages }), 201);
    const published = data<{ productCard: ProductCard }>(await request("POST", sessions + "/" + session.id + "/publish"));
    const references = "/api/suites/" + suiteId + "/library/references";
    const reference = data<{ id: string }>(await request("POST", references, { resourceId: versions.baseId, targetType: "task", targetId: versions.taskId }), 201);
    workspaces.push({ suiteId, actor, request, references, reference, versions, card, session, published: published.productCard, reverseBody, reverse });
  }
  for (const own of workspaces) {
    const { request } = own;
    const list = async (path: string) => data<{ items: { id: string }[]; total: number }>(await request("GET", path));
    const expectedIds = [...own.versions.ids, own.reverse.id].sort();
    for (const path of ["/api/library/assets", resources + "?scope=image"]) {
      const result = await list(path);
      assert.deepEqual(result.items.map(r => r.id).sort(), expectedIds);
      assert.equal(result.total, 5);
    }
    for (const id of expectedIds) {
      data(await request("GET", resources + "/" + id));
      assert.deepEqual((await request("GET", resources + "/" + id + "/preview")).raw, Buffer.from(own.suiteId));
    }
    const sessionPage = await list(sessions);
    assert.deepEqual(sessionPage.items.map(s => s.id), [own.session.id]);
    assert.equal(sessionPage.total, 1);
    assert.deepEqual((await list(cards)).items.map(c => c.id).sort(), [own.card.id, own.published.id].sort());
    assert.equal((await list(cards + "?limit=1")).total, 2);
    const cardSearch = await list(cards + "?keyword=" + encodeURIComponent("轻便"));
    assert.equal(cardSearch.total, 1);
    assert.deepEqual(cardSearch.items.map(c => c.id), [own.published.id]);
    const assetSearch = await list("/api/library/assets?query=" + encodeURIComponent("反推"));
    assert.equal(assetSearch.total, 1);
    assert.deepEqual(assetSearch.items.map(r => r.id), [own.reverse.id]);
    for (const other of workspaces.filter(item => item !== own)) {
      const hidden = async (method: string, path: string, body?: unknown) => {
        const result = await request(method, path, body);
        assert.equal(result.status, 404, method + " " + path + " " + JSON.stringify(result.body));
        return result;
      };
      const session = sessions + "/" + other.session.id;
      await hidden("GET", session);
      await hidden("POST", session + "/messages", { message: "继续" });
      await hidden("PATCH", session + "/draft", { supplierImages });
      await hidden("PATCH", session + "/draft", { supplierImages: [] });
      await hidden("PATCH", session + "/draft", null);
      await hidden("POST", session + "/publish");
      await hidden("DELETE", session);
      await hidden("POST", cards, { ...fields, sourceSessionId: other.session.id });
      for (const c of [other.card, other.published]) {
        const path = cards + "/" + c.id;
        await hidden("GET", path);
        await hidden("PATCH", path, { name: "改名" });
        await hidden("POST", path + "/archive");
        await hidden("POST", path + "/restore");
        await hidden("DELETE", path);
        await hidden("GET", c.supplierImages[0].originalPreviewUrl);
        await hidden("GET", c.supplierImages[0].thumbnailPreviewUrl);
      }
      await hidden("GET", other.session.supplierImages[0].originalPreviewUrl);
      await hidden("GET", other.session.supplierImages[0].thumbnailPreviewUrl);
      await hidden("POST", reversePath, { ...own.reverseBody, suiteId: other.suiteId });
      await hidden("POST", reversePath, other.reverseBody);
      await hidden("POST", resources + "/batch-delete", { ids: [own.reverse.id, other.reverse.id] });
      await hidden("GET", other.references);
      await hidden("POST", other.references, { resourceId: own.versions.baseId, targetType: "task", targetId: own.versions.taskId });
      await hidden("DELETE", other.references + "/" + other.reference.id);
      for (const id of [...other.versions.ids, other.reverse.id]) {
        const path = resources + "/" + id;
        await hidden("GET", path);
        await hidden("GET", path + "/preview");
        await hidden("POST", path + "/status", { status: "archived" });
        await hidden("DELETE", path);
        await hidden("POST", resources + "/batch-delete", { ids: [id] });
        const denied = await hidden("POST", own.references, { resourceId: id, targetType: "task", targetId: own.versions.taskId });
        assert.ok("error" in denied.body && denied.body.error.code === "LIBRARY_RESOURCE_NOT_FOUND");
      }
    }
  }
  for (const own of workspaces) {
    const { request, card, published, reverse, references, reference } = own;
    for (const image of [card.supplierImages[0], published.supplierImages[0], own.session.supplierImages[0]]) {
      for (const url of [image.originalPreviewUrl, image.thumbnailPreviewUrl]) {
        const preview = await request("GET", url);
        assert.equal(preview.status, 200);
        assert.ok(preview.raw?.length);
        assert.equal(preview.headers?.["cache-control"], "no-store");
      }
    }
    const updated = data<ProductCard>(await request("PATCH", cards + "/" + card.id, { name: "新名称" }));
    assert.equal(updated.revision, card.revision + 1);
    for (const [action, status] of [["archive", "archived"], ["restore", "published"]]) {
      assert.equal(data<ProductCard>(await request("POST", cards + "/" + card.id + "/" + action)).status, status);
    }
    for (const status of ["published", "archived", "draft"]) {
      assert.equal(data<LibraryResource>(await request("POST", resources + "/" + reverse.id + "/status", { status })).status, status);
    }
    assert.deepEqual(data<{ id: string }[]>(await request("GET", references)).map(ref => ref.id), [reference.id]);
    data(await request("DELETE", references + "/" + reference.id));
  }
  for (const own of workspaces) {
    data(await own.request("POST", cards + "/" + own.card.id + "/archive"));
    data(await own.request("POST", sessions, { message: "另一件新品" }), 201);
  }
  for (const own of workspaces) {
    for (const [path, expectedId] of [[cards + "?status=archived", own.card.id], [sessions + "?status=completed", own.session.id]]) {
      const page = data<{ items: { id: string }[]; total: number }>(await own.request("GET", path));
      assert.equal(page.total, 1, path);
      assert.deepEqual(page.items.map(item => item.id), [expectedId], path);
    }
  }
  const first = workspaces[0];
  const deletedAsset = resources + "/" + first.reverse.id;
  data(await first.request("DELETE", deletedAsset));
  assert.equal((await first.request("GET", deletedAsset)).status, 404);
  data(await first.request("DELETE", "/api/suites/" + first.suiteId));
  assert.equal((await first.request("GET", first.references)).status, 404);
  for (const [index, own] of workspaces.entries()) {
    const result = data<{ items: { id: string }[]; total: number }>(await own.request("GET", "/api/library/assets"));
    const expected = index === 0 ? own.versions.ids : [...own.versions.ids, own.reverse.id];
    assert.deepEqual(result.items.map(item => item.id).sort(), [...expected].sort());
    assert.equal(result.total, expected.length);
    for (const id of first.versions.ids) {
      assert.equal((await own.request("GET", resources + "/" + id)).status, index === 0 ? 200 : 404);
    }
  }
  // Imported assets can share a storage key. Retrying an import may update only the actor's row.
  const importedIds = new Set<string>();
  for (const own of workspaces) {
    await runWithRequestActor(own.actor, async () => {
      const input = { ...own.reverseBody, objectKey: "legacy/imported.png" };
      const imported = await libraryRepository.createReverseReferenceAsset(input);
      const retried = await libraryRepository.createReverseReferenceAsset({ ...input, title: own.suiteId });
      assert.equal(retried.id, imported.id);
      for (const id of importedIds) assert.equal(await libraryRepository.getResource(id), null);
      importedIds.add(imported.id);
    });
  }
  assert.equal(importedIds.size, users.length);
  await app.dispose();
}
