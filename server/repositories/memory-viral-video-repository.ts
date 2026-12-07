import { MemoryHookRepository } from "./viral-hook-repository.js";
import { creatorSeeds } from "../viral-video/creator-seeds.js";
import type { CreatorRecord, CreatorQuery } from "../viral-video/creator-record.js";
import { validateBatchImages, type ViralVideoRepository, type ViralBatch, type ViralProductImage, type ViralTask, type ViralVersion } from "./viral-video-repository.js";

// API timestamps contain either three or six fractional digits. Compare milliseconds
// first, then the remaining microseconds to match PostgreSQL's timestamptz order.
function compareCreatorTimes(a: string, b: string) {
  return Date.parse(a) - Date.parse(b) || Number(a.slice(23, -1)) - Number(b.slice(23, -1));
}

export class MemoryViralVideoRepository extends MemoryHookRepository implements ViralVideoRepository {
  private creators = new Map(creatorSeeds.map(row => [row.id, structuredClone(row)]));
  private deletedCreators = new Map<string, string>();

  async listCreators({ scope, market, afterId, afterTime, limit }: CreatorQuery) {
    const rows = [...this.creators.values()].filter(row => !this.deletedCreators.has(row.id));
    const byId = (a: CreatorRecord, b: CreatorRecord) => a.id < b.id ? -1 : Number(a.id > b.id);
    const page = scope === "system"
      ? rows.filter(row => row.sourceKind === "system_preset" && (!market || row.regionKeys.includes(market) || row.regionKeys.includes("global_other"))
          && (!afterId || row.id > afterId)).sort(byId)
      : rows.filter(row => {
          if (row.sourceKind === "system_preset") return false;
          if (!afterTime) return true;
          const order = compareCreatorTimes(row.createdAt, afterTime);
          return order < 0 || (order === 0 && row.id < afterId!);
        }).sort((a, b) => compareCreatorTimes(b.createdAt, a.createdAt) || byId(b, a));
    return structuredClone(page.slice(0, limit));
  }
  async getCreator(id: string) {
    return this.deletedCreators.has(id) ? null : structuredClone(this.creators.get(id) ?? null);
  }
  async addCreator(row: CreatorRecord) {
    if (this.creators.has(row.id)) throw new Error("DUPLICATE_CREATOR");
    this.creators.set(row.id, structuredClone(row));
  }
  async deleteCreator(id: string) {
    if (!this.creators.has(id) || this.deletedCreators.has(id)) return false;
    this.deletedCreators.set(id, new Date().toISOString());
    return true;
  }

  private batches = new Map<string, ViralBatch>();
  private images = new Map<string, ViralProductImage>();
  private tasks = new Map<string, ViralTask & { currentVersionId: string | null }>();
  private versions = new Map<string, ViralVersion>();

  async createBatch(batch: ViralBatch, images: ViralProductImage[]) {
    validateBatchImages(batch, images);
    if (this.batches.has(batch.suiteId) || images.some(i => this.images.has(i.id))) throw new Error("DUPLICATE_VIDEO_BATCH");
    this.batches.set(batch.suiteId, structuredClone(batch));
    for (const image of images) this.images.set(image.id, structuredClone(image));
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
  async getFeedSummary(suiteId: string) {
    const tasks = await this.listTasks(suiteId);
    const images = await this.listProductImages(suiteId);
    const completed = [...this.versions.values()].filter(v => v.suiteId === suiteId && v.status === "completed");
    const posters = tasks.flatMap(t => completed.filter(v => v.taskId === t.id && v.posterObjectKey).sort((a, b) => a.versionNo - b.versionNo));
    return { titles: tasks.map(t => t.title), completedCount: new Set(completed.map(v => v.taskId)).size,
      coverKey: images[0]?.thumbnailObjectKey ?? posters[0]?.posterObjectKey ?? null };
  }
}
