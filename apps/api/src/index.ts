import { enforceWorkspaceContext } from "@picagent/core/auth/request-actor";
import { Pool } from "pg";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";
import { createFastifyApp } from "./app.js";
import { initializeServerAuth } from "@picagent/core/auth/startup";
import { loadServerConfig } from "@picagent/core/config";
import { BullMQQueueAdapter } from "@picagent/core/queue/bullmq";
import { createPostgresStudio } from "@picagent/core/services/postgres-studio";
import { runMigrations } from "@picagent/core/migrations";
import { MinioStorage, MinioEndpointClient, createPublicMediaClient } from "@picagent/core/storage/minio-storage";
import { createImageEditorApi } from "./image-editor-api.js";
import { initializeObservability, shutdownObservability } from "@picagent/core/observability";

const config = loadServerConfig();
initializeObservability();
const pool = new Pool({ ...config.postgres, max: Math.max(6, Number(process.env.PG_POOL_MAX) || 16), connectionTimeoutMillis: 30_000, idleTimeoutMillis: 60_000 });
const minio = new MinioEndpointClient(config.minio);
const bull = config.queue.mode === "bullmq" ? await BullMQQueueAdapter.connect(config.queue) : undefined;
await runMigrations(pool, {
  recoverStaleAttempts: true,
  queueMode: config.queue.mode, pending: bull?.hasPendingJob.bind(bull), maxAgeMs: config.queue.maxAgeMs,
});
const authService = await initializeServerAuth(pool);
try {
  if (!(await minio.bucketExists(config.minio.bucket))) await minio.makeBucket(config.minio.bucket, config.minio.region);
} catch {
  console.warn("MinIO bucket readiness check failed; ask an administrator to create the configured bucket or grant bucket permissions.");
}
const storage = new MinioStorage(minio, config.minio.bucket, 300, config.minio.legacyBucket, createPublicMediaClient(config.minio));
const { editor, ...studio } = createPostgresStudio(pool, storage);
const app = createFastifyApp({
  authService,
  ...studio,
  imageEditorApi: createImageEditorApi(editor),
  queue: bull,
  videoTaskTimeoutMs: config.videoTaskTimeoutMs,
  videoPollIntervalMs: config.videoPollIntervalMs,
  videoProvider: new VibeApiVideoProvider(),
});
enforceWorkspaceContext();
await app.resumeInFlightViralVideoTasks();
await app.listen({ port: config.port, host: process.env.HOST?.trim() || "127.0.0.1" });
console.log("PicAgent suite API connected to PostgreSQL and MinIO");

async function shutdown() {
  await app.close();
  await app.dispose();
  await bull?.close();
  await shutdownObservability();
  await pool.end();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
