import { enforceWorkspaceContext } from "@picagent/core/auth/request-actor";
import { writeResponse } from "./http/write-response.js";
import { PostgresViralVideoRepository } from "@picagent/core/repositories/postgres-viral-video-repository";
import { PostgresListingRepository } from "@picagent/core/repositories/postgres-listing-copy-repository";
import http from "node:http";
import { workspacePath } from "@picagent/core/workspace-path";
import { Pool } from "pg";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";
import { createSuiteStudioApp } from "./app.js";
import { initializeServerAuth } from "@picagent/core/auth/startup";
import { isAuthPathname } from "./routes/auth-routes.js";
import { isApiPathname } from "./http/router.js";
import { loadServerConfig } from "@picagent/core/config";
import { runMigrations } from "@picagent/core/migrations";
import { readBoundedRequestBody } from "./request-body-limit.js";
import { createStaticAssetHandler } from "./http/static-assets.js";
import { GptImageProvider } from "@picagent/core/providers/gpt-image-provider";
import { ModelSettings, PostgresModelSettingsRepository } from "@picagent/core/model-settings";
import { defaultImageOptions } from "@picagent/shared/model-settings";
import { requestImageEditorEdit, supportedImageEditorOutpaintRatios } from "@picagent/core/providers/image-editor-provider";
import { PostgresPlanRepository } from "@picagent/core/repositories/postgres-plan-repository";
import { PostgresCategoryPromptRepository } from "@picagent/core/repositories/postgres-category-prompt-repository";
import { PostgresPlatformRepository } from "@picagent/core/repositories/postgres-platform-repository";
import { PostgresRagClient } from "@picagent/core/repositories/postgres-rag-client";
import { PostgresSuiteRepository } from "@picagent/core/repositories/postgres-suite-repository";
import { PostgresTaskRepository } from "@picagent/core/repositories/postgres-task-repository";
import { PostgresPromptRepository } from "@picagent/core/repositories/postgres-prompt-repository";
import { PostgresLibraryRepository } from "@picagent/core/repositories/postgres-library-repository";
import { PostgresReverseRepository } from "@picagent/core/repositories/postgres-reverse-repository";
import { PostgresPipelineRepository } from "@picagent/core/repositories/postgres-pipeline-repository";
import { PostgresProductCardRepository } from "@picagent/core/repositories/postgres-product-card-repository";
import { PostgresProductOnboardingRepository } from "@picagent/core/product-onboarding/index";
import { PostgresReplicaRepository } from "@picagent/core/repositories/postgres-replica-repository";
import { MinioStorage, MinioEndpointClient, createPublicMediaClient } from "@picagent/core/storage/minio-storage";
import { ImageEditorService, type ImageEditProvider, type ImageSource } from "@picagent/core/image-editor";
import { createImageEditorApi } from "./image-editor-api.js";
import { PostgresImageEditorRepository } from "@picagent/core/repositories/postgres-image-editor-repository";
import { DashScopeOcrProvider } from "@picagent/core/providers/dashscope-ocr-provider";
import sharp from "sharp";
import { initializeObservability, shutdownObservability } from "@picagent/core/observability";

const config = loadServerConfig();
initializeObservability();
const pool = new Pool({ ...config.postgres, max: Math.max(6, Number(process.env.PG_POOL_MAX) || 16), connectionTimeoutMillis: 30_000, idleTimeoutMillis: 60_000 });
const minio = new MinioEndpointClient(config.minio);
await runMigrations(pool, { recoverStaleAttempts: true });
const authService = await initializeServerAuth(pool);
try {
  if (!(await minio.bucketExists(config.minio.bucket))) await minio.makeBucket(config.minio.bucket, config.minio.region);
} catch {
  console.warn("MinIO bucket readiness check failed; ask an administrator to create the configured bucket or grant bucket permissions.");
}
const storage = new MinioStorage(minio, config.minio.bucket, 300, config.minio.legacyBucket, createPublicMediaClient(config.minio));
const modelSettings = new ModelSettings(new PostgresModelSettingsRepository(pool));
const resolveOcrProvider = async () => {
  const selected = await modelSettings.resolve("vision");
  return selected ? new DashScopeOcrProvider(selected.baseUrl, selected.apiKey, selected.model, 300_000, selected.source) : null;
};
const resolveImageEditorProvider = async (): Promise<ImageEditProvider | null> => {
  const selected = await modelSettings.resolve("image");
  if (!selected) return null;
  const imageProvider = new GptImageProvider(selected.baseUrl, selected.apiKey);
  const imageOptions = selected.imageOptions ?? defaultImageOptions(selected.model);
  return {
    name: "openai-compatible-image",
    version: selected.model,
    channel: selected.source,
    capabilitiesVersion: "v2",
    capabilities: () => ({
      imageToImage: process.env.IMAGE_EDITOR_IMAGE_TO_IMAGE !== "false",
      addText: process.env.IMAGE_EDITOR_ADD_TEXT !== "false",
      changeText: process.env.IMAGE_EDITOR_CHANGE_TEXT !== "false",
      redraw: process.env.IMAGE_EDITOR_REDRAW !== "false",
      erase: process.env.IMAGE_EDITOR_ERASE !== "false",
      outpaint: process.env.IMAGE_EDITOR_OUTPAINT !== "false",
      outpaintRatios: supportedImageEditorOutpaintRatios(imageOptions),
      currentVersionInput: process.env.IMAGE_EDITOR_CURRENT_VERSION !== "false",
    }),
    edit: (command, source) => requestImageEditorEdit(
      imageProvider, storage, selected.model, imageOptions, command, source,
    ),
  };
};
const taskRepository = new PostgresTaskRepository(pool);
const promptRepository = new PostgresPromptRepository(pool);
const imageEditorRepository = new PostgresImageEditorRepository(pool);
const resolveImageSource = async (versionId: string): Promise<ImageSource | null> => {
  const version = await imageEditorRepository.getSourceVersion(versionId);
  if (!version) return null;
  const object = await storage.get(version.objectKey);
  if (!object) return null;
  const { width, height } = await sharp(object.bytes).metadata();
  return { ...version, bytes: object.bytes, width, height };
};
const imageEditorApi = createImageEditorApi(new ImageEditorService(
  imageEditorRepository, resolveImageEditorProvider, storage, resolveImageSource, resolveOcrProvider,
  (sourceCardId, sourceVersionId) => imageEditorRepository.validateSource(sourceCardId, sourceVersionId),
  promptRepository,
  async (versionId) => (await imageEditorRepository.getSourceVersion(versionId))?.productInputs ?? null,
));
const app = createSuiteStudioApp({
  authService,
  repository: new PostgresSuiteRepository(pool),
  storage,
  modelSettings,
  videoTaskTimeoutMs: config.videoTaskTimeoutMs,
  videoPollIntervalMs: config.videoPollIntervalMs,
  videoProvider: new VibeApiVideoProvider(),
  promptRepository,
  platformRepository: new PostgresPlatformRepository(pool),
  planRepository: new PostgresPlanRepository(pool),
  categoryPromptRepository: new PostgresCategoryPromptRepository(pool),
  taskRepository,
  listingRepository: new PostgresListingRepository(pool),
  pipelineRepository: new PostgresPipelineRepository(pool),
  productCardRepository: new PostgresProductCardRepository(pool),
  productOnboardingRepository: new PostgresProductOnboardingRepository(pool),
  viralVideoRepository: new PostgresViralVideoRepository(pool),
  replicaRepository: new PostgresReplicaRepository(pool),
  imageEditorApi,
  libraryRepository: new PostgresLibraryRepository(pool),
  reverseRepository: new PostgresReverseRepository(pool),
  ragClient: new PostgresRagClient(pool),
});
enforceWorkspaceContext();
await app.resumeInFlightViralVideoTasks();
const serveStatic = createStaticAssetHandler(workspacePath("apps/web/dist"));

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
  const method = req.method ?? "GET";
  const headers = req.headers as Record<string, string>;
  const apiRequest = isApiPathname(requestUrl.pathname);
  if (isAuthPathname(requestUrl.pathname) || requestUrl.pathname.startsWith("/api/admin/")) res.setHeader("cache-control", "no-store");
  if (apiRequest) {
    const result = await app.requestHttp(method, requestUrl, headers, () => readBoundedRequestBody(req, res, requestUrl.pathname), {
      remoteAddress: req.socket.remoteAddress,
      encrypted: Boolean((req.socket as { encrypted?: boolean }).encrypted),
    });
    if (result) {
      req.resume();
      await writeResponse(res, result);
    }
    return;
  }
  const body = await readBoundedRequestBody(req, res, requestUrl.pathname);
  if (body === null) return;
  if (method === "GET") {
    const asset = await serveStatic(req.url ?? "/");
    if (asset) {
      res.statusCode = 200;
      res.setHeader("content-type", asset.contentType);
      res.setHeader("cache-control", asset.cacheControl);
      res.end(asset.bytes);
      return;
    }
  }
  await writeResponse(res, { status: 404, body: { error: { code: "NOT_FOUND", message: "请求不存在" }, requestId: "" } });
}

const server = http.createServer((req, res) => {
  void handleRequest(req, res).catch((error) => {
    console.error("Unhandled API request error", error instanceof Error ? error.message : error);
    if (res.headersSent || res.destroyed) { res.destroy(); return; }
    res.statusCode = 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "服务暂时不可用，请重试" }, requestId: "" }));
  });
});

server.listen(config.port, process.env.HOST?.trim() || "127.0.0.1", () => console.log("PicAgent suite API connected to PostgreSQL and MinIO"));
async function shutdown() { server.close(); await app.dispose(); await shutdownObservability(); await pool.end(); }
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
