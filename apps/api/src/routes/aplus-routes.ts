import type { FastifyInstance } from "fastify";
import * as schemas from "@picagent/shared/creation-schemas";
import type { StudioServices } from "@picagent/core/services/studio-services";
import { input, keyed, respond } from "../http/creation.js";

const errors = {
  resolution: "APLUS_INVALID_RESOLUTION", platform: "PLATFORM_NOT_FOUND", modules: "APLUS_INVALID_MODULES",
  targetMarket: "APLUS_TARGET_MARKET_REQUIRED", language: "APLUS_INVALID_LANGUAGE", visualStyle: "APLUS_INVALID_VISUAL_STYLE",
  sizePresets: "APLUS_INVALID_SIZE_PRESETS", productInfo: "APLUS_INVALID_PRODUCT_INFO", inputImageIds: "APLUS_INVALID_INPUT_IMAGES",
  productCardId: "PRODUCT_CARD_NOT_AVAILABLE", productCardRevision: "PRODUCT_CARD_NOT_AVAILABLE",
};

export function registerAplusRoutes(app: FastifyInstance, { pipeline, aplusGeneration, aplusPlanning, aplusResults }: StudioServices) {
  const base = "/api/aplus/:suiteId";
  app.post("/api/aplus/ai-write", input(schemas.aplusWriteSchema, errors), respond(({ body }) => aplusPlanning.aiWrite(body)));
  app.post("/api/aplus", keyed(schemas.aplusPlanSchema.partial(), errors), respond(({ idempotencyKey, body }) =>
    aplusPlanning.start(idempotencyKey, body)));
  app.get(base + "/studio-state", respond(({ params }) => pipeline.getStudioState(params.suiteId, "aplus")));
  app.patch(base + "/plan", input(schemas.aplusEditSchema, "APLUS_INVALID_PLAN_EDIT"), respond(({ params, body }) =>
    aplusPlanning.editPlan(params.suiteId, body)));
  app.post(base + "/replan", keyed(schemas.aplusPlanSchema.partial(), errors), respond(({ params, idempotencyKey, body }) =>
    aplusPlanning.start(idempotencyKey, body, params.suiteId)));
  app.post(base + "/confirm", keyed(schemas.aplusConfirmSchema, errors), respond(({ params, idempotencyKey, body }) =>
    aplusGeneration.confirm(params.suiteId, body, idempotencyKey)));
  app.post(base + "/resume", keyed(), respond(({ params, idempotencyKey }) =>
    aplusGeneration.resume(params.suiteId, idempotencyKey)));
  app.patch(base + "/order", input(schemas.aplusOrderSchema, "APLUS_INVALID_MODULES"), respond(({ params, body }) =>
    aplusResults.reorder(params.suiteId, body)));
  for (const action of ["long-image", "export"] as const) {
    app.get(base + "/" + action, respond(({ params, query }) =>
      aplusResults.exportResult(params.suiteId, action, query.get("preset"))));
  }
}
