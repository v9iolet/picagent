import type { PipelineRepository, SuitePipelineRun, SuiteRepository } from "../types.js";
import type { HookRepository } from "./viral-hook-repository.js";
import type { CreatorRecord, CreatorQuery } from "../viral-video/creator-record.js";
type Snapshot = Record<string, unknown>;

export interface ViralBatch {
  suiteId: string;
  inputSnapshot: Snapshot;
  productCardSnapshot: Snapshot | null;
  hookSnapshot: Snapshot | null;
  creatorSnapshot: Snapshot | null;
  planSnapshot: Snapshot | null;
}

export interface BatchStart {
  name: string;
  key: string;
  run: SuitePipelineRun;
  suites: SuiteRepository;
  pipelines: PipelineRepository;
}

export interface ScriptTransition {
  run: SuitePipelineRun;
  title: string | null;
  suites: SuiteRepository;
  pipelines: PipelineRepository;
}

export interface ViralProductImage {
  id: string;
  suiteId: string;
  ordinal: number;
  filename: string;
  mimeType: string;
  sha256: string;
  width: number;
  height: number;
  objectKey: string;
  thumbnailObjectKey: string;
}

export interface ViralTask {
  id: string;
  suiteId: string;
  ordinal: number;
  title: string;
  scriptType: string;
  storyboardSummary: string;
  postCopy: Snapshot | null;
}

export interface ViralVersion {
  ownerUserId?: string | null;
  id: string;
  taskId: string;
  suiteId: string;
  versionNo: number;
  status: "pending" | "running" | "completed" | "failed";
  videoPrompt: string;
  promptTemplateSnapshot: Snapshot;
  inputSnapshot: Snapshot;
  renderedPrompt?: string | null;
  providerTaskId?: string | null;
  channelSnapshot?: Snapshot | null;
  modelId?: string | null;
  videoObjectKey?: string | null;
  posterObjectKey?: string | null;
  mimeType?: string | null;
  byteSize?: number | null;
  durationSeconds?: number | null;
  aspectRatio?: string | null;
  resolution?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string;
  submittedAt?: string | null;
  completedAt?: string | null;
}

export interface ViralFeedSummary {
  titles: string[];
  completedCount: number;
  coverKey: string | null;
}

export interface ViralVideoRepository extends HookRepository {
  listCreators(query: CreatorQuery): Promise<CreatorRecord[]>;
  getCreator(id: string): Promise<CreatorRecord | null>;
  addCreator(record: CreatorRecord): Promise<void>;
  deleteCreator(id: string): Promise<boolean>;
  createBatch(batch: ViralBatch, images: ViralProductImage[]): Promise<void>;
  startBatch(batch: ViralBatch, images: ViralProductImage[], start: BatchStart): Promise<string>;
  getBatch(suiteId: string): Promise<ViralBatch | null>;
  listProductImages(suiteId: string): Promise<ViralProductImage[]>;
  listTasks(suiteId: string): Promise<Array<ViralTask & { currentVersionId: string | null }>>;
  listVersions(taskId: string): Promise<ViralVersion[]>;
  addTask(task: ViralTask): Promise<void>;
  addVersion(version: ViralVersion): Promise<void>;
  savePlan(suiteId: string, plan: Snapshot, cards: { task: ViralTask; version: ViralVersion }[], transition: ScriptTransition): Promise<boolean>;
  reopenVersionForSync(version: ViralVersion, runs: PipelineRepository): Promise<boolean>;
  beginNextVersion(version: ViralVersion, runs: PipelineRepository): Promise<boolean>;
  claimSubmission(id: string, claimed: boolean): Promise<boolean>;
  pollKey(id: string): Promise<string | null>;
  changePollKey(id: string, previous: string | null, next: string): Promise<boolean>;
  markSubmitted(version: ViralVersion): Promise<void>;
  finishVersion(version: ViralVersion, expected?: ViralVersion["status"]): Promise<void>;
  setCurrentVersion(taskId: string, versionId: string): Promise<boolean>;
  listInFlightVersions(suites: SuiteRepository, includeClaimed?: boolean): Promise<ViralVersion[]>;
  getFeedSummary(suiteId: string): Promise<ViralFeedSummary>;
}

export function validateBatchImages(batch: ViralBatch, images: ViralProductImage[]) {
  if (images.some(image => image.suiteId !== batch.suiteId || !Number.isInteger(image.ordinal) ||
      image.ordinal < 1 || image.ordinal > 5 || !Number.isInteger(image.width) || image.width <= 0 || !Number.isInteger(image.height) || image.height <= 0) ||
      new Set(images.map(i => i.id)).size !== images.length ||
      new Set(images.map(i => i.ordinal)).size !== images.length) throw new Error("INVALID_VIDEO_IMAGES");
}
