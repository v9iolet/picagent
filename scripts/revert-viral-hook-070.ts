// pnpm exec tsx --conditions=development scripts/revert-viral-hook-070.ts [--dry-run | --execute]
// Stop processes that still replay the withdrawn SQL before executing.
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { loadServerConfig } from "@picagent/core/config";
import { MinioEndpointClient } from "@picagent/core/storage/minio-storage";
import { builtinHooks } from "@picagent/core/viral-video/hook-seeds";
import { retiredHooks } from "./viral-hook-seeds/retired-hooks.js";

export { retiredHooks };

const keys = [...retiredHooks.values()].flatMap(id => [
  `viral-hooks/${id}/video.mp4`, `viral-hooks/${id}/cover.webp`,
]);

export async function restoreHooks(db: Pick<Client, "query">, execute: boolean) {
  if (builtinHooks.length !== 18 || builtinHooks.some(h => !h.externalVideoUrl?.startsWith("https://assets.mixkit.co/"))) {
    throw new Error("当前种子已变更，请使用恢复 Mixkit 时的代码。");
  }
  if (execute) await db.query("LOCK TABLE suite_workbench.viral_video_hooks IN SHARE ROW EXCLUSIVE MODE");
  const { rows } = await db.query(`SELECT id, is_builtin, owner_user_id, video_object_key, cover_object_key
    FROM suite_workbench.viral_video_hooks
    WHERE id = ANY($1::uuid[]) OR video_object_key = ANY($2) OR cover_object_key = ANY($2)`,
    [[...retiredHooks.keys(), ...builtinHooks.map(h => h.id)], keys]);
  const remove: string[] = [];
  for (const row of rows) {
    const mediaId = retiredHooks.get(row.id);
    if (mediaId && row.is_builtin && row.owner_user_id === null &&
        row.video_object_key === `viral-hooks/${mediaId}/video.mp4` &&
        row.cover_object_key === `viral-hooks/${mediaId}/cover.webp`) {
      remove.push(row.id);
    } else if (keys.includes(row.video_object_key) || keys.includes(row.cover_object_key)) {
      throw new Error(`其他钩子仍引用待删除文件，已停止：${row.id}`);
    }
  }
  const snapshots = await db.query(`SELECT 1 FROM suite_workbench.viral_video_batches
    WHERE hook_snapshot_json->>'videoObjectKey' = ANY($1)
       OR hook_snapshot_json->>'coverObjectKey' = ANY($1) LIMIT 1`, [keys]);
  if (snapshots.rowCount) throw new Error("历史批次仍引用待删除文件，已停止。");
  const missing = builtinHooks.filter(h => !rows.some(row => row.id === h.id));
  if (execute) {
    await db.query(`DELETE FROM suite_workbench.viral_video_hooks
      WHERE is_builtin AND owner_user_id IS NULL AND id = ANY($1::uuid[])`, [remove]);
    // Migration 069 supplies the same metadata defaults as defaultHookMetadata().
    for (const h of missing) {
      await db.query(`INSERT INTO suite_workbench.viral_video_hooks
        (id, name, category_code, intro, video_source_kind, external_video_url, external_cover_url,
         duration_seconds, width, height, is_builtin, sort_order, created_at)
        VALUES ($1,$2,$3,$4,'external_url',$5,$6,$7,$8,$9,true,$10,$11)`,
        [h.id, h.name, h.categoryCode, h.intro, h.externalVideoUrl, h.externalCoverUrl,
          h.durationSeconds, h.width, h.height, h.sortOrder, h.createdAt]);
    }
  }
  return { remove, insert: missing.map(h => h.id) };
}

async function main(args: string[]) {
  const execute = args.length === 1 && args[0] === "--execute";
  if (args.length > 1 || (args.length && !execute && args[0] !== "--dry-run")) {
    throw new Error("默认预演，仅支持 --dry-run 或 --execute");
  }
  const { postgres, minio } = loadServerConfig();
  if (minio.bucket !== "picagent-suite-workbench") throw new Error("请核对 MINIO_BUCKET");
  const storage = new MinioEndpointClient(minio);
  const objects: string[] = [];
  for await (const item of storage.listObjectsV2(minio.bucket, "viral-hooks/", true)) {
    if (keys.includes(item.name)) objects.push(item.name);
  }
  const db = new Client(postgres);
  await db.connect();
  try {
    await db.query(execute ? "BEGIN" : "BEGIN READ ONLY");
    const { remove, insert } = await restoreHooks(db, execute);
    console.log(execute ? "执行" : "dry-run", { remove, insert: insert.length, bucket: minio.bucket, objects });
    await db.query(execute ? "COMMIT" : "ROLLBACK");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
  // The runner replays every SQL file and has no migration ledger. Only clean up
  // storage after commit so an interrupted deletion can be retried safely.
  if (execute) {
    for (const key of objects) await storage.removeObject(minio.bucket, key);
    console.log("恢复完成");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
