import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { HookRecord } from "@picagent/shared/viral-video-hooks";
import type { StorageAdapter } from "@picagent/core/types";
import { hookLibraryManifest } from "@picagent/core/viral-video/hook-library-manifest";
import { atomicWrite, sha256 } from "./media.js";
import { isH3, modelSlug, type SeedState } from "./state.js";

// Keep this baseline independent of hook-seeds.ts, which publish replaces.
export const oldHookIds = Array.from({ length: 18 }, (_, i) =>
  "05700000-0000-4000-8000-" + String(i + 1).padStart(12, "0"));

export function artifacts(rows: HookRecord[], removeIds = oldHookIds) {
  const ts = `import type { HookRecord } from "@picagent/shared/viral-video-hooks";

export const builtinHooks: HookRecord[] = ${JSON.stringify(rows, null, 2)};
export const builtinHookCovers = new Map<string, string>();
`;
  const snake = (key: string) => key.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
  const records = rows.map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [snake(k), v])));
  const columns = Object.keys(records[0]).join(", ");
  const sql = `INSERT INTO suite_workbench.viral_video_hooks (${columns}, owner_user_id)
SELECT ${columns}, NULL
FROM jsonb_populate_recordset(NULL::suite_workbench.viral_video_hooks,
  '${JSON.stringify(records, null, 2).replaceAll("'", "''")}'::jsonb)
ON CONFLICT (id) DO NOTHING;

DELETE FROM suite_workbench.viral_video_hooks
WHERE is_builtin = true AND owner_user_id IS NULL AND id IN (
  ${removeIds.map(id => "'" + id + "'").join(",\n  ")}
);
`;
  return { ts, sql };
}

export function approvedSeeds(state: SeedState) {
  return hookLibraryManifest.flatMap(seed => {
    const approved = state.tasks.filter(task => task.id === seed.id && task.review?.status === "approved");
    if (approved.length > 1) throw new Error(seed.id + " 只能通过一个候选，请先退回其他模型");
    const [task] = approved;
    if (!task?.review) return [];
    if (isH3(task.model) && !task.review.noWatermark) throw new Error(seed.id + " 尚未人工确认无水印");
    if (!task.qc?.passed || !task.downloaded || task !== state.latest(seed, task.model) || !state.matches(seed, task)) {
      throw new Error(seed.id + " 审核记录与当前版本不符");
    }
    return [{ seed, task, qc: task.qc, reviewedAt: task.review.at, ...task.downloaded }];
  });
}

type Storage = Pick<StorageAdapter, "put" | "get">;
export async function upload(storage: Storage, key: string, contentType: string, bytes: Buffer, hash: string) {
  await storage.put({ key, contentType, bytes });
  const remote = await storage.get(key);
  if (!remote || sha256(remote.bytes) !== hash) throw new Error(key + " 上传后 SHA-256 不符");
}

export async function publish(state: SeedState, storage: Storage, tsPath: string, sqlPath: string) {
  const items = approvedSeeds(state);
  if (!items.length) throw new Error("没有审核通过的样片");
  if (!tsPath.endsWith(".ts") || !sqlPath.endsWith(".sql") || resolve(tsPath) === resolve(sqlPath)) {
    throw new Error("请指定 --seeds-out <文件.ts> 和 --sql-out <文件.sql>");
  }
  const rows: HookRecord[] = [];
  for (const { seed, task, qc, reviewedAt, videoSha256, mediaId } of items) {
    const dir = join(state.dir, seed.id, modelSlug(task.model));
    const video = await readFile(join(dir, "video.mp4"));
    const cover = await readFile(join(dir, "cover.webp"));
    if (sha256(video) !== videoSha256 || sha256(cover) !== qc.coverSha256) {
      throw new Error(seed.id + " 本地视频或封面 SHA-256 不符");
    }
    const videoObjectKey = `viral-hooks/${mediaId}/video.mp4`;
    const coverObjectKey = `viral-hooks/${mediaId}/cover.webp`;
    await upload(storage, videoObjectKey, "video/mp4", video, videoSha256);
    await upload(storage, coverObjectKey, "image/webp", cover, qc.coverSha256);
    const { id, name, categoryCode, intro, sortOrder, techniques, productCategories, requiredFeatures,
      compatibleTypes, revealAtMs, markets, languages, speechMode, aspectRatio } = seed;
    rows.push({ id, name, categoryCode, intro, sortOrder, techniques, productCategories, requiredFeatures,
      compatibleTypes, revealAtMs, markets, languages, speechMode, aspectRatio, videoObjectKey, coverObjectKey, videoSourceKind: "upload", isBuiltin: true,
      externalVideoUrl: null, externalCoverUrl: null, width: qc.width, height: qc.height,
      durationSeconds: qc.durationSeconds, createdAt: reviewedAt });
  }
  const { ts, sql } = artifacts(rows);
  await mkdir(dirname(tsPath), { recursive: true });
  await mkdir(dirname(sqlPath), { recursive: true });
  await atomicWrite(tsPath, ts, 0o644);
  await atomicWrite(sqlPath, sql, 0o644);
  for (const { task, mediaId } of items) task.published ??= { mediaId, at: new Date().toISOString() };
  await state.save();
  return rows;
}
