import { isGuestRequest, runWithOwnerUserId, runWithRequestActor, workspaceOwnerId } from "../auth/request-actor.js";
import { MemoryHookRepository } from "./viral-hook-repository.js";
import { creatorSeeds } from "../viral-video/creator-seeds.js";
import type { CreatorRecord, CreatorQuery } from "../viral-video/creator-record.js";
import { validateBatchImages, type BatchStart, type ScriptTransition, type ViralVideoRepository, type ViralBatch, type ViralProductImage, type ViralTask, type ViralVersion } from "./viral-video-repository.js";

// API timestamps contain either three or six fractional digits. Compare milliseconds
// first, then the remaining microseconds to match PostgreSQL's timestamptz order.
function compareCreatorTimes(a: string, b: string) {
  return Date.parse(a) - Date.parse(b) || Number(a.slice(23, -1)) - Number(b.slice(23, -1));
}

export class MemoryViralVideoRepository extends MemoryHookRepository implements ViralVideoRepository {
  private creators = new Map(creatorSeeds.map(row => [row.id, structuredClone(row)]));
  private creatorOwners = new Map<string, string | null>();
  private deletedCreators = new Map<string, string>();

  async listCreators({ scope, market, afterId, afterTime, limit }: CreatorQuery) {
    const rows = [...this.creators.values()].filter(row => !this.deletedCreators.has(row.id));
    const byId = (a: CreatorRecord, b: CreatorRecord) => a.id < b.id ? -1 : Number(a.id > b.id);
    const page = scope === "system"
      ? rows.filter(row => row.sourceKind === "system_preset" && (!market || row.regionKeys.includes(market) || row.regionKeys.includes("global_other"))
          && (!afterId || row.id > afterId)).sort(byId)
      : rows.filter(row => {
          if (row.sourceKind === "system_preset" || this.creatorOwners.get(row.id) !== workspaceOwnerId()) return false;
          if (!afterTime) return true;
          const order = compareCreatorTimes(row.createdAt, afterTime);
          return order < 0 || (order === 0 && row.id < afterId!);
        }).sort((a, b) => compareCreatorTimes(b.createdAt, a.createdAt) || byId(b, a));
    return structuredClone(page.slice(0, limit));
  }
  async getCreator(id: string) {
    const row = this.creators.get(id);
    if (!row || this.deletedCreators.has(id)) return null;
    if (row.sourceKind !== "system_preset" && (isGuestRequest() || this.creatorOwners.get(id) !== workspaceOwnerId())) return null;
    return structuredClone(row);
  }
  async addCreator(row: CreatorRecord) {
    if (this.creators.has(row.id)) throw new Error("DUPLICATE_CREATOR");
    if (row.sourceKind !== "system_preset") this.creatorOwners.set(row.id, workspaceOwnerId());
    this.creators.set(row.id, structuredClone(row));
  }
  async deleteCreator(id: string) {
    if (!await this.getCreator(id)) return false;
    this.deletedCreators.set(id, new Date().toISOString());
    return true;
  }

  private batchOwners = new Map<string, string>();
  private batches = new Map<string, ViralBatch>();
  private images = new Map<string, ViralProductImage>();
  private tasks = new Map<string, ViralTask & { currentVersionId: string | null }>();
  private versions = new Map<string, ViralVersion>();

  async createBatch(batch: ViralBatch, images: ViralProductImage[]) {
    validateBatchImages(batch, images);
    if (this.batches.has(batch.suiteId) || images.some(i => this.images.has(i.id))) throw new Error("DUPLICATE_VIDEO_BATCH");
    const owner = workspaceOwnerId();
    if (owner) this.batchOwners.set(batch.suiteId, owner);
    this.batches.set(batch.suiteId, structuredClone(batch));
    for (const image of images) this.images.set(image.id, structuredClone(image));
  }
  async startBatch(batch: ViralBatch, images: ViralProductImage[], start: BatchStart) {
    validateBatchImages(batch, images);
    const suite = await start.suites.createSuite(start.name, start.key, "viral_video", batch.suiteId);
    if (suite.id === batch.suiteId) {
      await this.createBatch(batch, images);
      await start.pipelines.createRun(start.run);
    }
    return suite.id;
  }
  async getBatch(suiteId: string) { return structuredClone(this.batches.get(suiteId) ?? null); }

  async listProductImages(suiteId: string) {
    return structuredClone([...this.images.values()].filter(i => i.suiteId === suiteId).sort((a, b) => a.ordinal - b.ordinal));
  }
  async listTasks(suiteId: string) {
    return structuredClone([...this.tasks.values()].filter(t => t.suiteId === suiteId).sort((a, b) => a.ordinal - b.ordinal));
  }
  async listVersions(taskId: string) {
    return structuredClone([...this.versions.values()].filter(v => v.taskId === taskId).sort((a, b) => a.versionNo - b.versionNo));
  }

  async addTask(task: ViralTask) {
    if (!this.batches.has(task.suiteId) || this.tasks.has(task.id) || !Number.isInteger(task.ordinal) ||
        task.ordinal < 1 || task.ordinal > 5 || [...this.tasks.values()].some(t => t.suiteId === task.suiteId && t.ordinal === task.ordinal)) {
      throw new Error("INVALID_VIDEO_TASK");
    }
    this.tasks.set(task.id, { ...structuredClone(task), currentVersionId: null });
  }
  async addVersion(version: ViralVersion) {
    if (this.tasks.get(version.taskId)?.suiteId !== version.suiteId || this.versions.has(version.id) ||
        !Number.isInteger(version.versionNo) || version.versionNo < 1 ||
        [...this.versions.values()].some(v => v.taskId === version.taskId && v.versionNo === version.versionNo)) {
      throw new Error("INVALID_VIDEO_VERSION");
    }
    this.versions.set(version.id, structuredClone({
      ...version,
      createdAt: version.createdAt ?? new Date().toISOString(),
      renderedPrompt: version.renderedPrompt ?? null,
      providerTaskId: version.providerTaskId ?? null,
      channelSnapshot: version.channelSnapshot ?? null,
      modelId: version.modelId ?? null,
      videoObjectKey: version.videoObjectKey ?? null,
      posterObjectKey: version.posterObjectKey ?? null,
      mimeType: version.mimeType ?? null,
      byteSize: version.byteSize ?? null,
      durationSeconds: version.durationSeconds ?? null,
      aspectRatio: version.aspectRatio ?? null,
      resolution: version.resolution ?? null,
      errorCode: version.errorCode ?? null,
      errorMessage: version.errorMessage ?? null,
      submittedAt: version.submittedAt ?? null,
      completedAt: version.completedAt ?? null,
    }));
  }
  async savePlan(suiteId: string, plan: Record<string, unknown>, cards: { task: ViralTask; version: ViralVersion }[], transition: ScriptTransition) {
    const batch = this.batches.get(suiteId);
    if (!batch || batch.planSnapshot) return false;
    batch.planSnapshot = structuredClone(plan);
    const inserted: string[] = [];
    try {
      for (const { task, version } of cards) {
        await this.addTask(task);
        inserted.push(task.id);
        await this.addVersion(version);
      }
      const { run, title, pipelines, suites } = transition;
      if (title) await suites.renameSuite?.(suiteId, title, String(run.config.initialName));
      if (!await pipelines.updateRun(run.id, { currentPhase: "video_generating", taskIds: inserted }, run)) {
        throw new Error("视频编剧阶段已结束");
      }
    } catch (error) {
      batch.planSnapshot = null;
      for (const id of inserted) this.tasks.delete(id);
      for (const [id,v] of this.versions) if (inserted.includes(v.taskId)) this.versions.delete(id);
      throw error;
    }
    return true;
  }
  async reopenVersionForSync(v: ViralVersion, runs: BatchStart["pipelines"]) {
    const row = this.versions.get(v.id);
    if (!row || row.status !== "failed" || row.taskId !== v.taskId || row.suiteId !== v.suiteId ||
        row.versionNo !== v.versionNo || !row.providerTaskId?.trim()) return false;
    for (const other of this.versions.values()) {
      if (other.taskId === row.taskId && (other.versionNo > row.versionNo ||
          other.status === "pending" || other.status === "running")) return false;
    }
    this.pollKeys.delete(v.id);
    this.versions.set(v.id, { ...row, status: "running", submittedAt: v.submittedAt,
      completedAt: null, errorCode: null, errorMessage: null });
    try {
      await this.resumeVideoRun(v.suiteId, runs);
      return true;
    } catch (error) {
      this.versions.set(v.id, row);
      throw error;
    }
  }
  async beginNextVersion(v: ViralVersion, runs: BatchStart["pipelines"]) {
    const rows = [...this.versions.values()].filter(row => row.taskId === v.taskId);
    if (Math.max(...rows.map(row => row.versionNo)) !== v.versionNo - 1 ||
        rows.some(row => row.status === "pending" || row.status === "running")) return false;
    await this.addVersion(v);
    await this.resumeVideoRun(v.suiteId, runs);
    return true;
  }
  private async resumeVideoRun(suiteId: string, runs: BatchStart["pipelines"]) {
    for (;;) {
      const run = await runs.getLatestRun(suiteId);
      if (!run) throw new Error("PIPELINE_NOT_FOUND");
      const resumed = await runs.updateRun(run.id, {
        status: "running", currentPhase: "video_generating", resumeCount: (run.resumeCount ?? 0) + 1,
        updatedAt: new Date().toISOString(), completedAt: null, errorCode: null, errorMessage: null,
      }, run);
      if (resumed) return;
    }
  }
  private readonly claims = new Set<string>();
  private readonly pollKeys = new Map<string, string>();

  async claimSubmission(id: string, claimed: boolean) {
    if (this.versions.get(id)?.status !== "pending" || this.claims.has(id) === claimed) return false;
    if (claimed) this.claims.add(id);
    else this.claims.delete(id);
    return true;
  }
  async pollKey(id: string) { return this.pollKeys.get(id) ?? null; }
  async changePollKey(id: string, previous: string | null, next: string) {
    if (this.versions.get(id)?.status !== "running" || (this.pollKeys.get(id) ?? null) !== previous) return false;
    this.pollKeys.set(id, next);
    return true;
  }
  async markSubmitted(v: ViralVersion) {
    if (this.versions.get(v.id)?.status === "pending") Object.assign(this.versions.get(v.id)!, {
      status: "running", providerTaskId: v.providerTaskId, renderedPrompt: v.renderedPrompt,
      channelSnapshot: structuredClone(v.channelSnapshot), modelId: v.modelId, submittedAt: v.submittedAt,
    });
  }
  async finishVersion(v: ViralVersion, expected?: ViralVersion["status"]) {
    const row = this.versions.get(v.id);
    if (!row || (expected && row.status !== expected) || !["running", "pending"].includes(row.status)) return;
    Object.assign(row, {status: v.status, videoObjectKey: v.videoObjectKey ?? null, mimeType: v.mimeType ?? null,
      byteSize: v.byteSize ?? null, completedAt: v.completedAt, errorCode: v.errorCode ?? null, errorMessage: v.errorMessage ?? null});
    if (v.status === "completed") this.tasks.get(row.taskId)!.currentVersionId = v.id;
  }
  async setCurrentVersion(taskId: string, versionId: string) {
    const version = this.versions.get(versionId);
    if (version?.taskId !== taskId || version.status !== "completed") return false;
    this.tasks.get(taskId)!.currentVersionId = versionId;
    return true;
  }
  async listInFlightVersions(suites: BatchStart["suites"], includeClaimed = false) {
    const active = [...this.versions.values()].filter(v => (v.status === "running" && v.providerTaskId?.trim()) ||
      (includeClaimed && v.status === "pending" && this.claims.has(v.id)));
    const visible = new Set<string>();
    for (const id of new Set(active.map(v => v.suiteId))) {
      const owner = this.batchOwners.get(id);
      const readSuite = () => suites.getSuite(id);
      const suite = owner
        ? await runWithOwnerUserId(owner, readSuite)
        : await runWithRequestActor({ kind: "offline_test" }, readSuite);
      if (suite?.origin === "viral_video") visible.add(id);
    }
    return structuredClone(active.filter(v => visible.has(v.suiteId)).map(v => ({ ...v, ownerUserId: this.batchOwners.get(v.suiteId) })));
  }
  async getFeedSummary(suiteId: string) {
    const tasks = await this.listTasks(suiteId);
    const images = await this.listProductImages(suiteId);
    const completed = [...this.versions.values()].filter(v => v.suiteId === suiteId && v.status === "completed");
    const posters = tasks.flatMap(t => completed.filter(v => v.taskId === t.id && v.posterObjectKey).sort((a, b) => a.versionNo - b.versionNo));
    return { titles: tasks.map(t => t.title), completedCount: new Set(completed.map(v => v.taskId)).size,
      coverKey: images[0]?.thumbnailObjectKey ?? posters[0]?.posterObjectKey ?? null };
  }
}
