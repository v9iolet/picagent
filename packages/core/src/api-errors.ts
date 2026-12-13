import { getCurrentActor } from "./auth/request-actor.js";
import { randomUUID } from "node:crypto";
import { pipelineErrorMessages } from "@picagent/shared/suite-pipeline-errors";
import type { AppResponse } from "./api-response.js";
import { commonErrorMessages } from "./errors/common.js";
import { authErrorMessages } from "./errors/auth.js";
import { suitePlanErrorMessages } from "./errors/suite-plan.js";
import { taskGenerationErrorMessages } from "./errors/task-generation.js";
import { libraryReverseErrorMessages } from "./errors/library-reverse.js";
import { replicaErrorMessages } from "./errors/replica.js";
import { aplusErrorMessages } from "./errors/aplus.js";
import { productCardErrorMessages } from "./errors/product-card.js";
import { mergeErrorCatalogs } from "./errors/merge-error-catalogs.js";

export const errorMessages: Record<string, string> = mergeErrorCatalogs(
  pipelineErrorMessages,
  commonErrorMessages,
  authErrorMessages,
  suitePlanErrorMessages,
  taskGenerationErrorMessages,
  libraryReverseErrorMessages,
  replicaErrorMessages,
  aplusErrorMessages,
  productCardErrorMessages,
);

export function fail(
  code: string,
  status = 400,
  message?: string,
  extra?: { missingFields?: string[]; details?: Record<string, unknown> },
): AppResponse {
  const actor = getCurrentActor();
  if (actor.kind === "user") {
    if (/^(?:.*_)?LLM_NOT_CONFIGURED$/.test(code) || code === "OCR_PROVIDER_UNAVAILABLE") code = "VISION_MODEL_NOT_CONFIGURED";
    if (code.endsWith("IMAGE_PROVIDER_NOT_CONFIGURED")) code = "IMAGE_MODEL_NOT_CONFIGURED";
    if (code === "VISION_MODEL_NOT_CONFIGURED" || code === "IMAGE_MODEL_NOT_CONFIGURED") {
      status = 503;
      message = code === "VISION_MODEL_NOT_CONFIGURED" ? "尚未配置默认视觉模型" : "尚未配置默认生图模型";
    }
    if (/TEMPLATE_(NOT_FOUND|OUTDATED|NOT_PUBLISHED)$/.test(code)) {
      message = actor.role === "admin" ? "请前往模板库发布最新提示词模板" : "系统提示词模板暂未就绪，请联系管理员";
    }
  }
  return {
    status,
    body: {
      error: {
        code,
        message: message ?? errorMessages[code] ?? "请求失败",
        ...(extra?.missingFields ? { missingFields: extra.missingFields } : {}),
        ...(extra?.details ? { details: extra.details } : {}),
      },
      requestId: randomUUID(),
    },
  };
}
