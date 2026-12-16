import { randomUUID } from "node:crypto";
import { UnrecoverableError } from "bullmq";
import { workspaceOwnerId } from "../auth/request-actor.js";
import { currentRequestId } from "../observability.js";
import type { PipelineRepository, SuitePipelineRun, SuiteRepository } from "../types.js";
import { InlineTestQueueAdapter } from "./inline.js";
import { isTransientError } from "./runtime.js";
import type { QueueHandler, QueueJob, QueueName, QueueRuntime } from "./runtime.js";

export function studioJob(queue: QueueName, name: string, jobId: string, suiteId?: string, versionId?: string): QueueJob {
  return {
    queue, name,
    data: {
      jobId, suiteId, versionId, ownerUserId: workspaceOwnerId(),
      requestId: currentRequestId() ?? randomUUID(),
      idempotencyKey: [name, jobId, versionId].filter(Boolean).join(":"),
    },
  };
}

export const visualAuditJobName = "task-visual-audit";
export function visualAuditJob(taskId: string, suiteId: string, versionId: string, auditId: string) {
  const job = studioJob("llm-plan", visualAuditJobName, taskId, suiteId, versionId);
  job.data.idempotencyKey += ":" + auditId;
  return job;
}

export function pipelineJob(name: string, run: SuitePipelineRun) {
  return studioJob("llm-plan", name, run.id, run.suiteId, String(run.resumeCount ?? 0));
}

export function submit(queue: QueueRuntime, job: QueueJob) {
  return queue.enqueue(job.queue, job.name, job.data);
}

// The upstream may already have billed a timed-out image. Leave ambiguous
// outcomes to the explicit retry operation with its frozen input snapshot.
export function retryImageRequest(error: unknown, last: boolean) {
  return !last && isTransientError(error) && !(error instanceof Error && ["IMAGE_PROVIDER_TIMEOUT", "IMAGE_TIMEOUT", "IMAGE_TOO_MANY_PENDING_TASKS"].includes(error.message));
}

export function createStudioJobs(queue: QueueRuntime, suites: SuiteRepository, runs: PipelineRepository, worker = false) {
  const consume = worker || queue instanceof InlineTestQueueAdapter;
  function register(name: string, handler: QueueHandler, lane: QueueName = "llm-plan") {
    if (consume) queue.register(lane, name, handler);
  }
  function pipeline(name: string, handler: (run: SuitePipelineRun, last: boolean) => Promise<void>) {
    register(name, async (data, attempt) => {
      if (!data.jobId || !data.suiteId || !await suites.getSuite(data.suiteId)) throw new Error("INVALID_SUITE_ID");
      const run = await runs.getRun(data.jobId);
      if (!run || run.suiteId !== data.suiteId) throw new Error("PIPELINE_NOT_FOUND");
      if (run.status !== "running" || pipelineJob(name, run).data.idempotencyKey !== data.idempotencyKey) return;
      await handler(run, attempt.last);
    });
    return async (run: SuitePipelineRun) => {
      try {
        await submit(queue, pipelineJob(name, run));
      } catch {
        await runs.updateRun(run.id, {
          status: "failed", errorCode: "PIPELINE_INTERRUPTED", errorMessage: "提交队列失败，请继续流水线",
          completedAt: new Date().toISOString(),
        }, run);
        throw new UnrecoverableError("PIPELINE_INTERRUPTED");
      }
    };
  }
  return { queue, register, pipeline, consume };
}

export type StudioJobs = ReturnType<typeof createStudioJobs>;
