import { workspaceOwnerId, isRegularUser, requireAdminActor } from "@picagent/core/auth/request-actor";
import { builtinHookCovers } from "@picagent/core/viral-video/hook-seeds";
import { randomUUID } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { VIRAL_HOOK_CATEGORIES } from "@picagent/shared/viral-video";
import {
  defaultHookMetadata, hookMetadataPatchSchema, type HookCategory, type HookFields, type HookMetadataFilters,
  type HookRecord, type HookView,
} from "@picagent/shared/viral-video-hooks";
import { fail } from "@picagent/core/api-errors";
import { ok, type AppResponse } from "@picagent/core/api-response";
import type { FastifyInstance } from "fastify";
import { input, respond, type CreationContext } from "../http/creation.js";
import * as schemas from "@picagent/shared/creation-schemas";
import { isPlainObject, isUuid } from "@picagent/core/http/validators";
import { storageRangeResponse } from "../http/storage-range.js";
import type { HookRepository } from "@picagent/core/repositories/viral-hook-repository";
import type { StorageAdapter } from "@picagent/core/types";
import {
  HookInputError,
  parseHookVideo,
  validateVideoSize,
  publicHookUrl,
  validDuration,
} from "@picagent/core/viral-video/hook-media";

const path = "/api/viral-video/hooks";
const missing = () => fail("HOOK_NOT_FOUND", 404, "开头钩子不存在或已删除");
function invalid(message: string): never {
  throw new HookInputError("HOOK_INPUT_INVALID", message);
}
function category(value: unknown): value is HookCategory {
  return typeof value === "string" && Object.hasOwn(VIRAL_HOOK_CATEGORIES, value);
}
function textField(value: unknown, max: number, name: string) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || [...text].length > max) invalid(`${name}须为 1 至 ${max} 字`);
  return text;
}
function withValidation(handler: (ctx: CreationContext) => Promise<AppResponse>) {
  return async (ctx: CreationContext) => {
    try {
      return await handler(ctx);
    } catch (err) {
      if (err instanceof HookInputError) return fail(err.code, 400, err.message);
      throw err;
    }
  };
}
function localKey(key: unknown, kind: "video" | "cover"): key is string {
  if (typeof key !== "string") return false;
  const parts = key.split("/");
  if (parts.length === 4 && isUuid(parts[1])) parts.splice(1, 1);
  const [prefix, id, file, ...rest] = parts;
  return (
    prefix === "viral-hooks" &&
    isUuid(id) &&
    !rest.length &&
    (kind === "cover" ? file === "cover.webp" : file === "video.mp4" || file === "video.mov")
  );
}

async function mediaFields(storage: StorageAdapter, data: Record<string, unknown>) {
  const empty = {
    videoObjectKey: null,
    coverObjectKey: null,
    externalVideoUrl: null,
    externalCoverUrl: null,
    width: null,
    height: null,
  };
  const videoSourceKind = data.videoSourceKind;
  if (videoSourceKind === "external_url") {
    if (data.videoObjectKey || data.coverObjectKey) invalid("请选择一种媒体来源");
    return {
      ...empty,
      videoSourceKind: "external_url" as const,
      externalVideoUrl: publicHookUrl(data.externalVideoUrl),
      externalCoverUrl: data.externalCoverUrl == null ? null : publicHookUrl(data.externalCoverUrl),
      durationSeconds: validDuration(data.durationSeconds),
    };
  }
  if (
    videoSourceKind !== "upload" ||
    data.externalVideoUrl ||
    data.externalCoverUrl ||
    !localKey(data.videoObjectKey, "video")
  )
    invalid("请选择已上传的钩子视频");
  const videoKey = data.videoObjectKey;
  const stat = await storage.stat?.(videoKey);
  if (!stat || !stat.size || !storage.getRange) invalid("上传的视频不存在");
  validateVideoSize(stat.size);
  const bytes = await buffer(await storage.getRange(videoKey, 0, stat.size - 1));
  const cover = data.coverObjectKey ?? null;
  if (cover !== null && (!localKey(cover, "cover") || !(await storage.stat?.(cover))))
    invalid("上传的封面不存在");
  return {
    ...empty,
    videoSourceKind: "upload" as const,
    videoObjectKey: data.videoObjectKey,
    coverObjectKey: cover,
    ...parseHookVideo(bytes),
  };
}

export function registerHookRoutes(app: FastifyInstance, repo: HookRepository, storage: StorageAdapter) {
  function view(row: HookRecord): HookView {
    return {
      ...row,
      videoPreviewUrl: row.externalVideoUrl ?? (row.videoObjectKey ? `${path}/${row.id}/video` : null),
      coverPreviewUrl:
        row.externalCoverUrl ??
        (row.coverObjectKey ? `${path}/${row.id}/cover` : (builtinHookCovers.get(row.id) ?? null)),
      canPassVideoReference: Boolean(
        row.externalVideoUrl || (row.videoObjectKey && storage.hasPublicMediaUrl()),
      ),
    };
  }
  app.get(path, { attachValidation: true, schema: { querystring: schemas.hookQuerySchema } }, respond(withValidation(async ({ query, request }) => {
      if (request.validationError) invalid("钩子筛选参数无效");
      const filters = request.query as HookMetadataFilters;
      const categoryCode = query.get("category") ?? "all";
      const limit = Number(query.get("limit") ?? 24);
      if ((categoryCode !== "all" && !category(categoryCode)) || !Number.isInteger(limit) || limit < 1 || limit > 50)
        invalid("分类或分页数量无效");
      let after = null;
      if (query.has("cursor")) {
        const match = /^(-?\d+):([\da-f-]+)$/i.exec(query.get("cursor")!);
        if (!match || !isUuid(match[2]) || Number(match[1]) < -2147483648 || Number(match[1]) > 2147483647)
          invalid("分页游标无效");
        after = { sortOrder: Number(match[1]), id: match[2].toLowerCase() };
      }
      const [rows, counts] = await Promise.all([
        repo.listHooks(categoryCode, after, limit + 1, filters), repo.hookCounts(filters),
      ]);
      const items = rows.slice(0, limit).map(view);
      const last = items[items.length - 1];
      return ok({
        items,
        nextCursor: rows.length > limit ? last.sortOrder + ":" + last.id : null,
        categories: Object.entries(VIRAL_HOOK_CATEGORIES).map(([code, name]) => ({
          code,
          name,
          count: counts[code as HookCategory] ?? 0,
        })),
      });
  })));
  app.get(path + "/:hookId/:kind", respond(async ({ params, headers }) => {
    const row = isUuid(params.hookId) && (await repo.getHook(params.hookId));
    if (!row || (params.kind !== "video" && params.kind !== "cover")) return missing();
    const key = params.kind === "video" ? row.videoObjectKey : row.coverObjectKey;
    return localKey(key, params.kind) ? storageRangeResponse(storage, key, headers.range) : missing();
  }));
  async function save({ body, params }: CreationContext) {
    const existing = params.hookId && isUuid(params.hookId) ? await repo.getHook(params.hookId) : null;
    if (existing?.isBuiltin) requireAdminActor();
    if (!isPlainObject(body)) invalid("钩子字段无效");
    if (params.hookId && !existing) return missing();
    const patch: Partial<HookFields> = {
      ...(existing ? {} : defaultHookMetadata()),
      ...hookMetadataPatchSchema.parse(body),
    };
    if (!existing || "name" in body) patch.name = textField(body.name, 40, "名称");
    if (!existing || "intro" in body) patch.intro = textField(body.intro, 200, "手法说明");
    if (!existing || "categoryCode" in body) {
      if (!category(body.categoryCode)) invalid("请选择钩子分类");
      patch.categoryCode = body.categoryCode;
    }
    if (!existing || "sortOrder" in body) {
      const sort = body.sortOrder ?? 0;
      if (typeof sort !== "number" || !Number.isInteger(sort) || sort < -2147483648 || sort > 2147483647)
        invalid("排序须为整数");
      patch.sortOrder = sort;
    }
    const media = [
      "videoSourceKind",
      "videoObjectKey",
      "externalVideoUrl",
      "coverObjectKey",
      "externalCoverUrl",
      "durationSeconds",
    ];
    if (!existing || media.some((key) => key in body)) {
      const sameSource =
        existing && (!body.videoSourceKind || body.videoSourceKind === existing.videoSourceKind);
      const owner = workspaceOwnerId();
      for (const field of ["videoObjectKey", "coverObjectKey"] as const) {
        const key = body[field];
        if (owner && typeof key === "string" && key !== existing?.[field] && !key.startsWith(`viral-hooks/${owner}/`)) return missing();
      }
      Object.assign(patch, await mediaFields(storage, { ...(sameSource ? existing : {}), ...body }));
    }
    const revealAtMs = patch.revealAtMs === undefined ? existing?.revealAtMs : patch.revealAtMs;
    const durationSeconds = patch.durationSeconds ?? existing?.durationSeconds;
    if (revealAtMs != null && durationSeconds != null && revealAtMs / 1000 > durationSeconds)
      invalid("揭晓时刻不能超过钩子视频时长");
    if (existing) {
      const updated = await repo.updateHook(existing.id, patch);
      return updated ? ok(view(updated)) : missing();
    }
    const row: HookRecord = {
      ...(patch as HookFields),
      id: randomUUID(),
      isBuiltin: false,
      createdAt: new Date().toISOString(),
    };
    await repo.createHook(row);
    return ok(view(row), 201);
  }
  app.post(path, input(schemas.hookSchema, "HOOK_INPUT_INVALID"), respond(withValidation(save)));
  app.patch(path + "/:hookId", input(schemas.hookPatchSchema.nullish(), "HOOK_INPUT_INVALID"), respond(withValidation(save)));
  app.delete(path + "/:hookId", respond(async ({ params }) => {
    if (!isUuid(params.hookId)) return missing();
    if (isRegularUser() && (await repo.getHook(params.hookId))?.isBuiltin) requireAdminActor();
    return await repo.deleteHook(params.hookId) ? ok({ id: params.hookId }) : missing();
  }));
}
