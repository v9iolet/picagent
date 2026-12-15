import { Pool } from "pg";
import { enforceWorkspaceContext } from "@picagent/core/auth/request-actor";
import { loadServerConfig } from "@picagent/core/config";
import { initializeObservability, shutdownObservability } from "@picagent/core/observability";
import { BullMQQueueAdapter } from "@picagent/core/queue/bullmq";
import { visualAuditJobName } from "@picagent/core/queue/studio-jobs";
import { queueNames } from "@picagent/core/queue/runtime";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";
import { createPublicMediaClient, MinioEndpointClient, MinioStorage } from "@picagent/core/storage/minio-storage";

import { createPostgresStudio } from "@picagent/core/services/postgres-studio";
import { createStudioServices } from "@picagent/core/services/studio-services";

const config = loadServerConfig();
if (config.queue.mode !== "bullmq") throw new Error("Worker requires QUEUE_MODE=bullmq and REDIS_URL");
enforceWorkspaceContext();
initializeObservability(config.queue.workerMetricsPort ?? null);
const pool = new Pool({ ...config.postgres, max: Number(process.env.PG_POOL_MAX) || 16, connectionTimeoutMillis: 30_000 });
let queue: BullMQQueueAdapter | undefined;
try {
  await pool.query("SELECT 1");
  const storage = new MinioStorage(new MinioEndpointClient(config.minio), config.minio.bucket, 300, config.minio.legacyBucket, createPublicMediaClient(config.minio));
  queue = await BullMQQueueAdapter.connect(config.queue);
  const { viral } = createStudioServices({
    ...createPostgresStudio(pool, storage), queue, videoProvider: new VibeApiVideoProvider(),
    videoPollIntervalMs: config.videoPollIntervalMs, videoTaskTimeoutMs: config.videoTaskTimeoutMs,
  }, "worker");
  queue.assertRegistered("llm-plan", visualAuditJobName);
  await viral.resumeInFlightViralVideoTasks();
  await queue.startWorkers();
  const stop = new Promise<void>(resolve => {
    process.once("SIGINT", () => resolve());
    process.once("SIGTERM", () => resolve());
  });
  console.log("PicAgent worker ready:", queueNames.join(", "), "pid=" + process.pid);
  await stop;
} finally {
  try {
    await queue?.close();
  } finally {
    await shutdownObservability();
    await pool.end();
  }
}
console.log("PicAgent worker stopped");
