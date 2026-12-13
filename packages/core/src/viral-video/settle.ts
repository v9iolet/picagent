import { now } from "../api-response.js";
import type { ViralVideoRepository } from "../repositories/viral-video-repository.js";
import type { PipelineRepository } from "../types.js";

export async function summarizeViralRun(suiteId: string, repo: ViralVideoRepository, runs: PipelineRepository) {
  const run = await runs.getLatestRun(suiteId);
  if (!run || run.status !== "running") return;
  const tasks = await repo.listTasks(suiteId);
  const versions = await Promise.all(tasks.map(t => repo.listVersions(t.id)));
  if (!tasks.length || versions.flat().some(v => v.status === "pending" || v.status === "running")) return;
  const success = versions.filter(rows => rows.some(v => v.status === "completed")).length;
  const status = success === tasks.length ? "completed" : success ? "partial_failed" : "failed";
  await runs.updateRun(run.id, { status, currentPhase: status === "completed" ? "done" : "video_generating",
    completedAt: now(), errorCode: success === tasks.length ? null : "VIDEO_GENERATION_FAILED",
    errorMessage: success === tasks.length ? null : "部分或全部任务生成失败，请查看任务卡" }, run);
}
