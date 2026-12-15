import { readVisualQcSummary } from "@picagent/shared/visual-qc";
import { randomUUID } from "node:crypto";
import type { StudioDependencies } from "../app-dependencies.js";
import { imageEditProductInputs } from "../image-editor.js";
import { submit, visualAuditJob, visualAuditJobName, type StudioJobs } from "../queue/studio-jobs.js";
import type { ProductTopology, SuiteTask, TaskImageVersion } from "../types.js";
import type { createModelResolvers } from "./model-resolvers.js";
import { pendingVisualAudit, runVisualQcWithRepair } from "./visual-qc.js";

export function taskVersionProductInputs(version: TaskImageVersion, versions: TaskImageVersion[]) {
  const products = imageEditProductInputs(version.contextSnapshot.inputImages);
  // Older single-card generations recorded their preceding output as the sole product input.
  if (products.length === 1 && Array.isArray(version.contextSnapshot.inputImages) && version.contextSnapshot.inputImages.length === 1) {
    const preceding = versions.find((item) => item.objectKey === products[0].objectKey && item.versionNumber < version.versionNumber);
    if (preceding) return taskVersionProductInputs(preceding, versions);
  }
  return products;
}

export function createVisualAudits(
  deps: StudioDependencies, jobs: StudioJobs, resolveVision: ReturnType<typeof createModelResolvers>["resolveVision"],
) {
  const repo = deps.taskRepository;
  const reservation = () => ({ id: randomUUID(), expiresAt: Date.now() + 30 * 60_000 });

  async function enqueue(task: SuiteTask, version: TaskImageVersion) {
    const pending = pendingVisualAudit(version);
    if (!pending || !repo) return;
    try {
      await submit(jobs.queue, visualAuditJob(task.id, task.suiteId, version.id, pending.id));
    } catch (error) {
      await repo.updateVisualAudit(version, null);
      throw error;
    }
  }

  async function request(task: SuiteTask, version: TaskImageVersion) {
    if (pendingVisualAudit(version)) return true;
    const pending = reservation();
    if (!await repo?.updateVisualAudit(version, pending)) return false;
    await enqueue(task, { ...version, contextSnapshot: { ...version.contextSnapshot, visualAuditPending: pending } });
    return true;
  }

  jobs.register(visualAuditJobName, async ({ suiteId, jobId, versionId, idempotencyKey }) => {
    if (!repo || !suiteId || !jobId || !versionId || (await deps.repository.getSuite(suiteId))?.origin !== "suite_studio")
      throw new Error("INVALID_SUITE_ID");
    const task = await repo.getTask(jobId);
    if (task?.suiteId !== suiteId || task.originKind !== "suite_plan" || task.status === "archived")
      throw new Error("INVALID_SUITE_TASK");
    const { versions } = await repo.listTaskVersions(jobId);
    const version = versions.find(v => v.id === versionId);
    const pending = version && pendingVisualAudit(version);
    if (!version || !pending || visualAuditJob(jobId, suiteId, versionId, pending.id).data.idempotencyKey !== idempotencyKey) return;

    const load = async (key: string) => {
      const stored = await deps.storage.get(key);
      if (!stored) throw new Error("TASK_INVALID_SOURCE");
      return { bytes: stored.bytes, mimeType: stored.contentType };
    };
    const refs = taskVersionProductInputs(version, versions);
    const result = await (async () => {
      if (!refs.length) throw new Error("TASK_INVALID_SOURCE");
      const [generatedImage, referenceImages] = await Promise.all([
        load(version.objectKey), Promise.all(refs.map(ref => load(ref.objectKey))),
      ]);
      const { visualQc } = await runVisualQcWithRepair({
        resolveVision, referenceImages, generatedImage, basePrompt: "",
        categoryCode: task.categoryCode ?? null, productTopology: version.contextSnapshot.productTopology as ProductTopology | undefined,
      });
      return visualQc;
    })().catch(() => ({
      enabled: true, status: "skipped" as const, skippedReason: "source_unavailable",
      attemptsChecked: 0, repaired: false, initialIssues: [], finalIssues: [],
    }));
    const prior = readVisualQcSummary(version.contextSnapshot.visualQc);
    const summary = result.status === "skipped" && prior?.status === "warning"
      ? { ...prior, skippedReason: result.skippedReason } : result;
    await repo.updateVisualAudit(version, null, summary);
  });
  return { reservation, enqueue, request };
}
