/**
 * pnpm exec tsx --conditions=development scripts/generate-viral-hook-seeds.ts --owner <userId|email> [--only <id,...>] [--max-tasks 24] [--execute]
 * ... review --id <id> --status approved|rejected --reviewer <name> --reason <text> [--confirm-no-watermark]
 * ... publish --seeds-out <hook-seeds.ts> --sql-out <migration.sql> [--execute]
 *
 * Generation requires both ffmpeg and ffprobe. Set FFMPEG_PATH and FFPROBE_PATH
 * if the tools are not in PATH. Both are checked before any paid submission.
 * Generation and publish default to read-only previews. Keep var/viral-hook-seeds/state.json
 * across runs and worktree moves. If POST was interrupted, reconcile with the gateway
 * before filling in providerTaskId in that entry. If the gateway confirms there is
 * no task, mark failed=true, reject and bump the version. Never remove the reservation.
 */
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import type { VideoProvider } from "@picagent/core/types";
import { runWithOwnerUserId } from "@picagent/core/auth/request-actor";
import { loadServerConfig } from "@picagent/core/config";
import { ModelSettings, PostgresModelSettingsRepository } from "@picagent/core/model-settings";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";
import { MinioEndpointClient, MinioStorage } from "@picagent/core/storage/minio-storage";
import { workspacePath } from "@picagent/core/workspace-path";
import { budget, generate, plan } from "./viral-hook-seeds/generate.js";
import { approvedSeeds, publish } from "./viral-hook-seeds/publish.js";
import { reviewTask, selectSeeds, withState } from "./viral-hook-seeds/state.js";

export async function runSeedCommand(args: string[], dir = workspacePath("var", "viral-hook-seeds"),
  provider: VideoProvider = new VibeApiVideoProvider(), media?: Parameters<typeof generate>[6]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    owner: { type: "string" }, only: { type: "string" }, "max-tasks": { type: "string" },
    execute: { type: "boolean" }, "dry-run": { type: "boolean" },
    id: { type: "string" }, status: { type: "string" }, reason: { type: "string" }, reviewer: { type: "string" },
    "confirm-no-watermark": { type: "boolean" },
    "seeds-out": { type: "string" }, "sql-out": { type: "string" },
  } });
  const command = positionals[0] ?? "generate";
  if (positionals.length > 1 || !["generate", "review", "publish"].includes(command)) throw new Error("子命令应为 generate、review 或 publish");
  const allowed = command === "generate" ? ["owner", "only", "max-tasks", "execute", "dry-run"] :
    command === "review" ? ["id", "status", "reason", "reviewer", "confirm-no-watermark"] : ["seeds-out", "sql-out", "execute", "dry-run"];
  for (const key of Object.keys(values)) {
    if (!allowed.includes(key)) throw new Error(`${command} 不接受 --${key}`);
  }
  const execute = values.execute === true;
  if (execute && values["dry-run"]) throw new Error("--execute 与 --dry-run 不能同时使用");
  const mode = execute ? "execute" : "dry-run";

  if (command === "review") {
    if (!values.id || values.id.includes(",")) throw new Error("review 请指定单个 --id");
    const [seed] = selectSeeds(values.id);
    return withState(dir, true, state => reviewTask(state, seed, values.status ?? "", values.reason ?? "", values.reviewer ?? "",
      values["confirm-no-watermark"]));
  }
  if (command === "publish") {
    return withState(dir, execute, async state => {
      console.log(JSON.stringify({ mode, approved: approvedSeeds(state).map(({ seed }) => seed.id) }));
      if (!execute) return;
      const { minio } = loadServerConfig();
      const storage = new MinioStorage(new MinioEndpointClient(minio), minio.bucket);
      await publish(state, storage, values["seeds-out"] ?? "", values["sql-out"] ?? "");
    });
  }

  const seeds = selectSeeds(values.only);
  const max = budget(values["max-tasks"] === undefined ? undefined : Number(values["max-tasks"]));
  if (!values.owner?.trim()) throw new Error(`计划 ${seeds.length} 条样片，请用 --owner <userId|email> 指定制作账号以解析渠道`);
  const config = loadServerConfig();
  const pool = new Pool({ ...config.postgres, max: 1, connectionTimeoutMillis: 5000, options: "-c default_transaction_read_only=on" });
  try {
    const { rows: [owner] } = await pool.query<{ id: string; username: string; role: string }>(
      `SELECT id, username, role FROM suite_workbench.auth_users
       WHERE (id::text = lower($1) OR lower(email) = lower($1)) AND status = 'active' AND deleted_at IS NULL`,
      [values.owner.trim()],
    ).catch(() => { throw new Error("无法读取制作账号，请检查 PostgreSQL 连接与用户表"); });
    if (!owner) throw new Error("未找到启用的制作账号，请核对 --owner 用户 ID 或邮箱");
    return await runWithOwnerUserId(owner.id, async () => {
      const settings = new ModelSettings(new PostgresModelSettingsRepository(pool));
      const channel = await settings.resolve("video").catch(() => { throw new Error("无法读取该账号的视频渠道配置"); });
      if (!channel) throw new Error(`${owner.username} 未配置可用的默认视频模型，请检查模型偏好与渠道密钥`);
      await withState(dir, execute, async state => {
        const summary = { mode, owner, channelName: channel.source.channelName, channelId: channel.source.channelId,
          model: channel.model, ...plan(state, seeds, owner.id, channel, max),
          publicMediaStorageEnabled: Boolean(config.minio.publicEndpoint) };
        console.log(JSON.stringify(summary, null, 2).replaceAll(channel.apiKey, "[redacted]"));
        if (!execute) return;
        await generate(state, seeds, owner.id, channel, max, provider, media);
      });
    });
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runSeedCommand(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : "钩子素材处理失败");
  process.exitCode = 1;
});
