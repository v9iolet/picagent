import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { AplusModuleCode } from "@picagent/shared/aplus";
import type { CanvasLayout, CompleteTaskAttemptInput, InputImage, PlanSnapshot, SuiteTask, TaskGenerationAttempt, TaskGenerationBatch, TaskImageVersion, TaskPreviewVersion, TaskRepository, TaskResultSlot } from "../types.js";

function cancelPendingAudit(version: TaskImageVersion) {
  if (!version.contextSnapshot.visualAuditPending) return version;
  const { visualAuditPending: _pending, ...contextSnapshot } = version.contextSnapshot;
  return { ...version, contextSnapshot };
}

export class MemoryTaskRepository implements TaskRepository {
  private tasks = new Map<string, SuiteTask>(); private batches = new Map<string, TaskGenerationBatch>();
  private slots = new Map<string, TaskResultSlot>(); private attempts = new Map<string, TaskGenerationAttempt>();
  private versions = new Map<string, TaskImageVersion>(); private batchKeys = new Map<string, string>(); private layouts = new Map<string, CanvasLayout>(); private reverseKeys = new Map<string, string[]>(); private customTaskKeys = new Map<string, string>();
  async createAplusTasks(tasks: SuiteTask[]) {
    for (const task of tasks) {
      if (!this.tasks.has(task.id)) this.tasks.set(task.id, structuredClone(task));
    }
  }
  async reorderAplusModules(suiteId: string, modules: AplusModuleCode[]) {
    const active = [...this.tasks.values()].filter((task) => task.suiteId === suiteId && task.originKind === "aplus" && task.status !== "archived");
    const actual = new Set(active.map((task) => task.moduleCode));
    if (!active.length || actual.size !== modules.length || modules.some((code) => !actual.has(code))) return false;
    const order = new Map(modules.map((code, index) => [code, index + 1]));
    const updatedAt = new Date().toISOString();
    for (const task of active) this.tasks.set(task.id, { ...task, sortOrder: order.get(task.moduleCode!)!, updatedAt });
    return true;
  }
  async createCustomTask(input: { suiteId: string; planSnapshotId: string | null; imageType: "main" | "detail"; title: string; purpose: string; promptDraft: string; sourceInputImageId: string | null; generationParams: Record<string, unknown>; idempotencyKey?: string }) {
    if (input.idempotencyKey) {
      const existingId = this.customTaskKeys.get(`${input.suiteId}:${input.idempotencyKey}`);
      if (existingId && this.tasks.has(existingId)) return { task: this.tasks.get(existingId)!, duplicate: true };
    }
    const now = new Date().toISOString();
    const existing = await this.listTasks(input.suiteId);
    const ordinal = existing.reduce((max, item) => Math.max(max, item.ordinal), 0) + 1;
    const task: SuiteTask = {
      id: randomUUID(),
      suiteId: input.suiteId,
      planSnapshotId: input.planSnapshotId,
      planItemId: null,
      ordinal,
      imageType: input.imageType,
      title: input.title,
      purpose: input.purpose,
      promptDraft: input.promptDraft,
      promptRevision: 1,
      sourceInputImageId: input.sourceInputImageId,
      generationParams: { size: "1K", quality: "medium", ...input.generationParams },
      status: input.sourceInputImageId ? "pending" : "incomplete",
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      originKind: "suite_plan",
      replicaReferenceId: null,
      replicaReferenceObjectKey: null,
      referenceImageIds: input.sourceInputImageId ? [input.sourceInputImageId] : [],
      factRefs: [],
      promptSha256: taskPromptHash(input.promptDraft),
    };
    this.tasks.set(task.id, task);
    if (input.idempotencyKey) this.customTaskKeys.set(`${input.suiteId}:${input.idempotencyKey}`, task.id);
    return { task, duplicate: false };
  }
  async createTasksFromSnapshot(suiteId: string, snapshot: PlanSnapshot, inputImages: InputImage[]) {
    const now = new Date().toISOString();
    const activePlanItemIds = new Set(snapshot.items.map((item) => item.id));
    for (const task of [...this.tasks.values()].filter((item) => item.suiteId === suiteId && item.planItemId !== null && !activePlanItemIds.has(item.planItemId) && item.status !== "archived")) this.tasks.set(task.id, { ...task, status: "archived", archivedAt: task.archivedAt ?? now, updatedAt: now });
    const existing = [...this.tasks.values()].filter((task) => task.suiteId === suiteId); const created: SuiteTask[] = [];
    for (const item of snapshot.items) {
      if (existing.some((task) => task.planItemId === item.id)) continue;
      const task: SuiteTask = { id: randomUUID(), suiteId, planSnapshotId: snapshot.id, planItemId: item.id, ordinal: item.ordinal, imageType: item.imageType, title: item.title, purpose: item.purpose, promptDraft: item.prompt, promptRevision: 1, sourceInputImageId: item.referenceImageIds?.[0] ?? inputImages[0]?.id ?? null, generationParams: { size: "1K", quality: "medium", ...(item.suggestedParams ?? {}), ...(item.aspectRatio ? { aspectRatio: item.aspectRatio } : {}) }, status: inputImages.length ? "pending" : "incomplete", archivedAt: null, createdAt: now, updatedAt: now, categoryCode: item.categoryCode, referenceImageIds: item.referenceImageIds ?? [], factRefs: item.factRefs ?? [], globalStyleCard: item.globalStyleCard, promptSha256: item.promptSha256 ?? taskPromptHash(item.prompt), originKind: "suite_plan", replicaReferenceId: null, replicaReferenceObjectKey: null };
      this.tasks.set(task.id, task); created.push(task);
    }
    return { tasks: [...this.tasks.values()].filter((task) => task.suiteId === suiteId).sort((a, b) => a.ordinal - b.ordinal), created };
  }
  async createReverseTasks(input: { suiteId: string; reversePlanId: string; taskGroupId: string; mode: "main" | "detail"; idempotencyKey: string; items: Array<{ referenceId: string; ordinal: number; filename: string; promptVersionId: string; prompt: string }> }) {
    const key = `${input.suiteId}:${input.idempotencyKey}`; const existing = this.reverseKeys.get(key);
    if (existing) return { tasks: await this.listTasks(input.suiteId), created: existing.map((id) => this.tasks.get(id)!).filter(Boolean), duplicate: true };
    const now = new Date().toISOString(); const offset = (await this.listTasks(input.suiteId)).reduce((max, task) => Math.max(max, task.ordinal), 0); const created: SuiteTask[] = [];
    for (const item of input.items) {
      const task: SuiteTask = { id: randomUUID(), suiteId: input.suiteId, planSnapshotId: null, planItemId: null, ordinal: offset + item.ordinal, imageType: input.mode, title: item.filename, purpose: "爆品参考图反推生图", promptDraft: item.prompt, promptRevision: 1, sourceInputImageId: null, generationParams: { size: "1K", quality: "medium" }, status: "incomplete", archivedAt: null, createdAt: now, updatedAt: now, originKind: "reverse_import", reversePlanId: input.reversePlanId, reverseReferenceId: item.referenceId, reversePromptVersionId: item.promptVersionId, reverseTaskGroupId: input.taskGroupId, replicaReferenceId: null, replicaReferenceObjectKey: null, sourceLibraryReferenceId: null, sourceResourceVersionId: null, sourceRevision: 0, referenceImageIds: [item.referenceId], factRefs: [], promptSha256: taskPromptHash(item.prompt) };
      this.tasks.set(task.id, task); created.push(task);
    }
    this.reverseKeys.set(key, created.map((task) => task.id)); return { tasks: await this.listTasks(input.suiteId), created, duplicate: false };
  }
  async createReplicaTasks(input: { suiteId: string; globalStyleCard?: Record<string, unknown>; items: Array<{ referenceId: string; referenceObjectKey: string; ordinal: number; title: string; purpose: string; prompt: string; generationParams: Record<string, unknown> }> }) {
    const now = new Date().toISOString();
    const existing = await this.listTasks(input.suiteId);
    const created: SuiteTask[] = [];
    for (const item of [...input.items].sort((a, b) => a.ordinal - b.ordinal)) {
      const found = existing.find((task) => task.originKind === "replica" && task.replicaReferenceId === item.referenceId && task.status !== "archived");
      if (found) continue;
      const task: SuiteTask = {
        id: randomUUID(),
        suiteId: input.suiteId,
        planSnapshotId: null,
        planItemId: null,
        ordinal: item.ordinal,
        imageType: "main",
        title: item.title,
        purpose: item.purpose,
        promptDraft: item.prompt,
        promptRevision: 1,
        sourceInputImageId: null,
        generationParams: { size: "1K", quality: "medium", ...item.generationParams },
        status: "pending",
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
        originKind: "replica",
        replicaReferenceId: item.referenceId,
        replicaReferenceObjectKey: item.referenceObjectKey,
        sourceLibraryReferenceId: null,
        sourceResourceVersionId: null,
        sourceRevision: 0,
        referenceImageIds: [item.referenceId],
        factRefs: [],
        globalStyleCard: input.globalStyleCard ?? {},
        promptSha256: taskPromptHash(item.prompt),
      };
      this.tasks.set(task.id, task);
      created.push(task);
    }
    return { tasks: await this.listTasks(input.suiteId), created };
  }
  async getTask(id: string) { return this.tasks.get(id) ?? null; }
  async listTasks(suiteId: string) { return [...this.tasks.values()].filter((task) => task.suiteId === suiteId).sort((a, b) => a.ordinal - b.ordinal); }
  listAllTasks(): SuiteTask[] { return [...this.tasks.values()]; }
  listAllVersions(): Array<{ task: SuiteTask; version: TaskImageVersion; attempt?: TaskGenerationAttempt }> {
    const entries: Array<{ task: SuiteTask; version: TaskImageVersion; attempt?: TaskGenerationAttempt }> = [];
    for (const version of this.versions.values()) {
      const task = this.tasks.get(version.taskId);
      if (!task) continue;
      entries.push({ task, version, attempt: this.attempts.get(version.attemptId) });
    }
    return entries;
  }
  async updateTask(id: string, patch: Partial<Pick<SuiteTask, "title" | "purpose" | "promptDraft" | "sourceInputImageId" | "generationParams" | "status" | "sourceLibraryReferenceId" | "sourceResourceVersionId" | "sourceRevision">>) { const current = this.tasks.get(id); if (!current) return null; const now = new Date().toISOString(); const changed = patch.promptDraft !== undefined && patch.promptDraft !== current.promptDraft; const archivedAt = patch.status === "archived" ? (current.archivedAt ?? now) : current.archivedAt; const next = { ...current, ...patch, archivedAt, promptRevision: changed ? current.promptRevision + 1 : current.promptRevision, updatedAt: now }; this.tasks.set(id, next); return next; }
  async beginBatch(input: { batch: TaskGenerationBatch; slots: TaskResultSlot[]; attempts: TaskGenerationAttempt[]; singleTaskParams?: SuiteTask["generationParams"] }, singleTaskPrompt?: string) {
    const { batch } = input;
    const scope = `${batch.suiteId}:${batch.idempotencyKey}`;
    const existing = this.batchKeys.get(scope);
    if (existing) {
      const slots = [...this.slots.values()].filter((slot) => slot.batchId === existing);
      const attempts = [...this.attempts.values()].filter((attempt) => this.slots.get(attempt.slotId)?.batchId === existing);
      return { batch: this.batches.get(existing)!, slots, attempts, duplicate: true };
    }
    const targetIds = new Set(batch.taskIds);
    for (const attempt of this.attempts.values()) {
      const slot = this.slots.get(attempt.slotId);
      if (attempt.status === "running" && slot && targetIds.has(slot.taskId)) throw new Error("TASK_GENERATION_IN_PROGRESS");
    }
    if (singleTaskPrompt !== undefined) {
      const task = this.tasks.get(batch.taskIds[0])!;
      const revision = task.promptRevision + Number(task.promptDraft !== singleTaskPrompt);
      this.tasks.set(task.id, { ...task, generationParams: input.singleTaskParams ?? task.generationParams, promptDraft: singleTaskPrompt, promptRevision: revision, promptSha256: createHash("sha256").update(singleTaskPrompt).digest("hex") });
      input.attempts[0].promptSnapshot.promptRevision = revision;
    }
    this.batches.set(batch.id, batch);
    this.batchKeys.set(scope, batch.id);
    input.slots.forEach((slot) => this.slots.set(slot.id, slot));
    input.attempts.forEach((attempt) => this.attempts.set(attempt.id, attempt));
    for (const id of targetIds) {
      const task = this.tasks.get(id);
      if (task) this.tasks.set(id, { ...task, status: "generating", updatedAt: batch.createdAt });
    }
    return { ...input, duplicate: false };
  }
  async getBatch(id: string) { return this.batches.get(id) ?? null; }
  async listBatches(suiteId: string) { return [...this.batches.values()].filter((batch) => batch.suiteId === suiteId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  async getSlot(id: string) { return this.slots.get(id) ?? null; }
  async listSlots(suiteId: string) { const taskIds = new Set((await this.listTasks(suiteId)).map((task) => task.id)); return [...this.slots.values()].filter((slot) => taskIds.has(slot.taskId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }
  async getAttempt(id: string) { return this.attempts.get(id) ?? null; }
  async completeAttempt(input: CompleteTaskAttemptInput) {
    const attempt = this.attempts.get(input.attemptId);
    const slot = this.slots.get(input.slotId);
    const task = this.tasks.get(input.taskId);
    if (!attempt || !slot || !task || attempt.status !== "running") throw new Error("INVALID_TASK_ATTEMPT");
    const old = [...this.versions.values()].filter((version) => version.taskId === task.id);
    for (const version of old) this.versions.set(version.id, { ...cancelPendingAudit(version), isCurrent: false });
    const id = randomUUID();
    const version: TaskImageVersion = {
      id, taskId: task.id, slotId: slot.id, attemptId: attempt.id, versionNumber: old.length + 1,
      objectKey: input.objectKey, processObjectKeys: input.processObjectKeys, sha256: input.sha256,
      width: input.width, height: input.height, mimeType: input.mimeType,
      generatedSize: input.generatedSize ?? null, deliverySize: input.deliverySize ?? null,
      deliveryObjectKey: input.deliveryObjectKey ?? null,
      promptSnapshot: { ...attempt.promptSnapshot, ...input.promptSnapshotPatch },
      contextSnapshot: { ...attempt.contextSnapshot, ...input.contextSnapshotPatch },
      isCurrent: true, isFinal: false, createdAt: input.completedAt,
      previewUrl: `/api/suite-tasks/${task.id}/versions/${id}/preview`,
    };
    const completedAttempt: TaskGenerationAttempt = { ...attempt, promptSnapshot: version.promptSnapshot, contextSnapshot: version.contextSnapshot, status: "succeeded", finishedAt: input.completedAt };
    this.versions.set(id, version);
    this.attempts.set(attempt.id, completedAttempt);
    this.slots.set(slot.id, { ...slot, status: "succeeded", selectedVersionId: id, completedAt: input.completedAt });
    this.tasks.set(task.id, { ...task, status: task.status === "archived" ? "archived" : "generated", updatedAt: input.completedAt });
    await this.refreshBatch(slot.batchId, input.completedAt);
    return { attempt: completedAttempt, version };
  }
  async failAttempt(id: string, code: string, message: string, completedAt: string) { const attempt = this.attempts.get(id); if (!attempt) throw new Error("INVALID_TASK_ATTEMPT"); const slot = this.slots.get(attempt.slotId); const task = slot ? this.tasks.get(slot.taskId) : null; const failed = { ...attempt, status: "failed" as const, errorCode: code, errorMessage: message, finishedAt: completedAt }; this.attempts.set(id, failed); if (slot) this.slots.set(slot.id, { ...slot, status: "failed", completedAt }); if (task) this.tasks.set(task.id, { ...task, status: task.status === "archived" ? "archived" : "failed", updatedAt: completedAt }); if (slot) await this.refreshBatch(slot.batchId, completedAt); return failed; }
  async updateVisualAudit(...[version, pending, result]: Parameters<TaskRepository["updateVisualAudit"]>) {
    const current = this.versions.get(version.id);
    if (!current?.isCurrent || current.isFinal || current.taskId !== version.taskId ||
        this.tasks.get(current.taskId)?.status === "archived" ||
        !isDeepStrictEqual(current.contextSnapshot, version.contextSnapshot)) return false;
    const { visualAuditPending: _pending, ...context } = current.contextSnapshot;
    this.versions.set(version.id, { ...current, contextSnapshot: {
      ...context, ...(pending && { visualAuditPending: pending }), ...(result && { visualQc: result }),
    } });
    return true;
  }

  async selectVersion(taskId: string, versionId: string, selection: "current" | "final") {
    if (this.versions.get(versionId)?.taskId !== taskId) return null;
    const flag = selection === "current" ? "isCurrent" : "isFinal";
    for (const item of this.versions.values()) {
      if (item.taskId !== taskId) continue;
      const selected = item.id === versionId;
      const version = selection === "current" || selected ? cancelPendingAudit(item) : item;
      this.versions.set(item.id, { ...version, [flag]: selected });
    }
    return this.versions.get(versionId)!;
  }
  async clearFinalVersion(taskId: string) { for (const item of [...this.versions.values()].filter((item) => item.taskId === taskId && item.isFinal)) this.versions.set(item.id, { ...item, isFinal: false }); }
  async listTaskVersions(taskId: string) { return { versions: [...this.versions.values()].filter((version) => version.taskId === taskId).sort((a, b) => b.versionNumber - a.versionNumber), attempts: [...this.attempts.values()].filter((attempt) => this.slots.get(attempt.slotId)?.taskId === taskId).sort((a, b) => a.startedAt.localeCompare(b.startedAt)) }; }
  async listPreviewVersionsByTaskIds(taskIds: string[]) {
    const result = new Map<string, TaskPreviewVersion>();
    if (!taskIds.length) return result;
    const wanted = new Set(taskIds);
    const grouped = new Map<string, TaskImageVersion[]>();
    for (const version of this.versions.values()) {
      if (!wanted.has(version.taskId)) continue;
      const list = grouped.get(version.taskId);
      if (list) list.push(version);
      else grouped.set(version.taskId, [version]);
    }
    for (const [taskId, versions] of grouped) {
      versions.sort(
        (a, b) =>
          Number(b.isFinal) - Number(a.isFinal) ||
          Number(b.isCurrent) - Number(a.isCurrent) ||
          b.versionNumber - a.versionNumber,
      );
      const picked = versions[0];
      if (picked) result.set(taskId, { taskId, versionId: picked.id, previewUrl: picked.previewUrl });
    }
    return result;
  }
  async getLayout(suiteId: string) { return this.layouts.get(suiteId) ?? null; }
  async saveLayout(suiteId: string, expectedVersion: number, layout: Omit<CanvasLayout, "id" | "suiteId" | "layoutVersion" | "updatedAt">) { const current = this.layouts.get(suiteId); if (current && JSON.stringify({ viewport: current.viewport, nodes: current.nodes, groups: current.groups }) === JSON.stringify(layout)) return current; if (current && current.layoutVersion !== expectedVersion) throw new Error("LAYOUT_VERSION_CONFLICT"); const saved: CanvasLayout = { ...layout, id: current?.id ?? randomUUID(), suiteId, layoutVersion: (current?.layoutVersion ?? 0) + 1, updatedAt: new Date().toISOString() }; this.layouts.set(suiteId, saved); return saved; }
  private async refreshBatch(id: string, finishedAt: string) { const batch = this.batches.get(id); if (!batch) return; const slots = [...this.slots.values()].filter((slot) => slot.batchId === id); const done = slots.filter((slot) => slot.status === "succeeded").length; const failed = slots.filter((slot) => slot.status === "failed").length; const status = done + failed < slots.length ? "running" : failed === slots.length ? "failed" : failed ? "partial" : "completed"; this.batches.set(id, { ...batch, status, finishedAt: status === "running" ? null : finishedAt }); }
}
export function taskPromptHash(prompt: string) { return createHash("sha256").update(prompt).digest("hex"); }
