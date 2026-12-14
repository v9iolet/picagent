import { REPLICA_REQUEST_BODY_MAX_BYTES } from "../request-body-limit.js";
import { fail } from "@picagent/core/api-errors";
import type { FastifyInstance } from "fastify";
import { input, keyed, respond } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";

export function registerReplicaRoutes(app: FastifyInstance, { deps, pipeline, replicaPipeline }: StudioServices) {
  app.post("/api/replicas", {
    bodyLimit: REPLICA_REQUEST_BODY_MAX_BYTES,
    ...keyed(schemas.replicaSchema.partial(), {
      references: "INVALID_INPUT_IMAGE", products: "REPLICA_INVALID_PRODUCTS",
      sceneType: "REPLICA_INVALID_SCENE_TYPE", cloneLevel: "REPLICA_INVALID_CLONE_LEVEL",
      unifiedRequirement: "REPLICA_INVALID_REQUIREMENT", productInfo: "REPLICA_INVALID_PRODUCT_INFO", _: "REPLICA_INVALID_OPTIONS",
    }),
  }, respond(({ idempotencyKey, body: requestBody }) => replicaPipeline.createReplica(idempotencyKey, requestBody)));

  app.get("/api/replicas/:suiteId/studio-state", respond(async ({ params }) => {
    const suite = await deps.repository.getSuite(params.suiteId);
    if (!suite) return fail("INVALID_SUITE_ID", 404);
    if (suite.origin !== "replica") return fail("INVALID_SUITE_ORIGIN", 400);
    return pipeline.getStudioState(params.suiteId);
  }));

  app.post("/api/replicas/:suiteId/resume", keyed(), respond(({ params, idempotencyKey }) => replicaPipeline.resumeReplica(params.suiteId, idempotencyKey)));

  app.post("/api/replicas/:suiteId/tasks/:taskId/reverse-asset", input(schemas.replicaAssetSchema.nullish()), respond(({ params, body: requestBody }) => replicaPipeline.saveReverseAsset(params.suiteId, params.taskId, requestBody)));

  const preview = respond(async ({ params, query }) => {
    const queryKind = query.get("kind");
    const kind = (params.kind ?? queryKind) === "original" ? "original" : "thumbnail";
    return replicaPipeline.previewReference(params.suiteId, params.referenceId, kind);
  });
  app.get("/api/replicas/:suiteId/references/:referenceId/preview", preview);
  app.get("/api/replicas/:suiteId/references/:referenceId/preview/:kind", preview);
}
