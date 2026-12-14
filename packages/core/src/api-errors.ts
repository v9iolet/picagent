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
  {
    INVALID_LISTING_CONFIG: "请检查上架文案的生成配置",
    LISTING_INVALID_CONTENT: "请检查上架文案内容",
    SOURCE_VERSION_REQUIRED: "请选择要编辑的图片版本",
    EDIT_OPERATION_REQUIRED: "请提供图片编辑操作",
    INVALID_VERSION_SELECTION: "请选择有效的图片版本",
    INVALID_IMAGE_EDIT_OPERATION_IDS: "请选择有效的编辑操作",
    INVALID_IMAGE_EDIT_TOOL: "请选择有效的编辑工具",
    INVALID_PLAN_ATTEMPT: "找不到对应的规划记录",
    INVALID_TASK_ATTEMPT: "找不到对应的任务记录",
    REVERSE_WHITE_RESOURCE_LIMIT: "白底图数量超过限制",
    HOOK_INPUT_INVALID: "请检查开头钩子的名称、分类和内容",
    INVALID_CREATOR_IMAGE: "请上传有效的达人肖像图片",
    INVALID_CREATOR_INPUT: "请检查达人信息及市场选项",
    INVALID_PRODUCT_IMAGES: "请上传 1–5 张商品原图",
    INVALID_VIDEO_FORM: "请检查视频批次输入格式",
    INVALID_VIDEO_PROMPT: "视频提示词须为 1 至 4000 个字符",
    INVALID_CURRENT_VERSION: "请选择同一任务下已完成的视频版本",
    INVALID_SCRIPT_RETRY: "当前批次无法重试编剧",
    INVALID_VIDEO_SYNC: "当前版本没有可同步的上游任务",
    INVALID_VIDEO_RETRY: "当前任务无法重新生成",
    VIRAL_INVALID_DRAFT_TEXT: "请检查待改写的文案",
    VIRAL_IMAGES_REQUIRED: "请上传商品图片",
    VIRAL_INVALID_OPTION: "请检查视频文案生成选项",
    VIDEO_MODEL_NOT_CONFIGURED: "尚未配置默认视频模型",
    IMAGE_MODEL_NOT_CONFIGURED: "尚未配置默认生图模型",
    VISION_MODEL_NOT_CONFIGURED: "尚未配置默认视觉模型",
    NOT_FOUND: "请求不存在",
  },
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
