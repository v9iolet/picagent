import { Pool } from "pg";
import { enforceWorkspaceContext } from "@picagent/core/auth/request-actor";
import { loadServerConfig } from "@picagent/core/config";
import { listingOperations } from "@picagent/core/listing-copy-generation";
import { ModelSettings, PostgresModelSettingsRepository } from "@picagent/core/model-settings";
import { initializeObservability, shutdownObservability } from "@picagent/core/observability";
import { BullMQQueueAdapter } from "@picagent/core/queue/bullmq";
import { queueNames } from "@picagent/core/queue/runtime";
import { PostgresListingRepository } from "@picagent/core/repositories/postgres-listing-copy-repository";
import { PostgresPlatformRepository } from "@picagent/core/repositories/postgres-platform-repository";
import { PostgresPromptRepository } from "@picagent/core/repositories/postgres-prompt-repository";
import { createModelResolvers } from "@picagent/core/services/model-resolvers";
import { MinioEndpointClient, MinioStorage } from "@picagent/core/storage/minio-storage";

const config = loadServerConfig();
if (config.queue.mode !== "bullmq") throw new Error("Worker requires QUEUE_MODE=bullmq and REDIS_URL");
enforceWorkspaceContext();
initializeObservability(config.queue.workerMetricsPort ?? null);
const pool = new Pool({ ...config.postgres, max: Number(process.env.PG_POOL_MAX) || 16, connectionTimeoutMillis: 30_000 });
let queue: BullMQQueueAdapter | undefined;
try {
  await pool.query("SELECT 1");
  const modelSettings = new ModelSettings(new PostgresModelSettingsRepository(pool));
  const storage = new MinioStorage(new MinioEndpointClient(config.minio), config.minio.bucket, 300, config.minio.legacyBucket);
  queue = await BullMQQueueAdapter.connect(config.queue);
  listingOperations({
    jobs: new PostgresListingRepository(pool), storage,
    platforms: new PostgresPlatformRepository(pool),
    prompts: new PostgresPromptRepository(pool),
    vision: createModelResolvers({ modelSettings }).resolveVision,
  }).register(queue);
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
