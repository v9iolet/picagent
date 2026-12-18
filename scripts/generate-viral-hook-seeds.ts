/**
 * pnpm exec tsx --conditions=development scripts/generate-viral-hook-seeds.ts <command> [options]
 * prepare-ref --owner <userId|email|username> [--only <ids>] [--image-model <model>] [--max-images 24] [--public-ref-base-url <https://...>] [--execute]
 * review-ref --id <id> --status approved|rejected --reviewer <name> --reason <text>
 * generate --owner <userId|email|username> [--only <ids>] [--model <model>] [--resolution 1080p] [--max-tasks 24] [--fail-fast] [--execute]
 * review --id <id> [--model <model>] --status approved|rejected --reviewer <name> --reason <text> [--confirm-no-watermark]
 * Only expose <id>/product.png at the public base. Never serve this workspace. To refresh a MinIO
 * signature, repeat prepare-ref. Reconcile pending imageAttempts before marking them failed.
 * ... publish --seeds-out <hook-seeds.ts> --sql-out <migration.sql> [--execute]
 *
 * Video generation requires both ffmpeg and ffprobe. Set FFMPEG_PATH and FFPROBE_PATH
 * if the tools are not in PATH. Both are checked before any paid video submission.
 * Generation and publish default to read-only previews. Keep var/viral-hook-seeds/state.json
 * across runs and worktree moves. If POST was interrupted, reconcile with the gateway
 * before filling in providerTaskId in that entry. If the gateway confirms there is
 * no task, mark failed=true, reject and bump the version. Never remove the reservation.
 */
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { Pool } from "pg";
import { resolveModelSpec } from "@picagent/shared/model-settings";
import type { VideoProvider } from "@picagent/core/types";
import { runWithOwnerUserId } from "@picagent/core/auth/request-actor";
import { loadServerConfig } from "@picagent/core/config";
import { ModelSettings, PostgresModelSettingsRepository } from "@picagent/core/model-settings";
import { VibeApiVideoProvider } from "@picagent/core/providers/vibeapi-video-provider";
import { createPublicMediaClient, MinioEndpointClient, MinioStorage } from "@picagent/core/storage/minio-storage";
import { workspacePath } from "@picagent/core/workspace-path";
import { budget, generate, plan } from "./viral-hook-seeds/generate.js";
import { approvedSeeds, publish } from "./viral-hook-seeds/publish.js";
import { reviewTask, selectSeeds, withState } from "./viral-hook-seeds/state.js";
import { imagePlan, prepareReferences, publicHttps, reviewReference } from "./viral-hook-seeds/reference.js";

async function resolveChannel<C extends "image" | "video">(settings: ModelSettings, capability: C, modelId?: string) {
  if (modelId === undefined) return settings.resolve(capability);
  const { channels, preferences } = await settings.read();
  const matches = channels.filter(c => c.hasApiKey && c.models.some(m => m.capability === capability && m.id === modelId));
  const channel = matches.find(c => c.id === preferences[capability]?.channelId) ?? matches[0];
  if (channel) return settings.resolve(capability, { channelId: channel.id, modelId });
  if (capability !== "video" || !modelId.trim()) return null;
  // Use the preferred gateway for unlisted video IDs without changing the owner's settings.
  const preferred = await settings.resolve(capability);
  if (preferred?.protocol !== "openai-videos") return null;
  return { ...preferred, model: modelId, ...resolveModelSpec(modelId, "video", "openai-videos") };
}

export async function runSeedCommand(args: string[], dir = workspacePath("var", "viral-hook-seeds"),
  provider: VideoProvider = new VibeApiVideoProvider(), media?: Parameters<typeof generate>[6]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    owner: { type: "string" }, only: { type: "string" }, "max-tasks": { type: "string" },
    "max-images": { type: "string" }, "public-ref-base-url": { type: "string" }, "image-model": { type: "string" },
    model: { type: "string" }, resolution: { type: "string" }, "fail-fast": { type: "boolean" },
    execute: { type: "boolean" }, "dry-run": { type: "boolean" },
    id: { type: "string" }, status: { type: "string" }, reason: { type: "string" }, reviewer: { type: "string" },
    "confirm-no-watermark": { type: "boolean" },
    "seeds-out": { type: "string" }, "sql-out": { type: "string" },
  } });
  const command = positionals[0] ?? "generate";
  const common = ["owner", "only", "execute", "dry-run"];
  const review = ["id", "status", "reason", "reviewer"];
  const commands: Record<string, string[]> = {
    generate: [...common, "max-tasks", "model", "resolution", "fail-fast"],
    "prepare-ref": [...common, "max-images", "image-model", "public-ref-base-url"],
    "review-ref": review,
    review: [...review, "confirm-no-watermark", "model"],
    publish: ["seeds-out", "sql-out", "execute", "dry-run"],
  };
  if (positionals.length > 1 || !Object.hasOwn(commands, command)) throw new Error("无效子命令");
  const allowed = commands[command];
  for (const key of Object.keys(values)) {
    if (!allowed.includes(key)) throw new Error(`${command} 不接受 --${key}`);
  }
  const execute = values.execute === true;
  if (execute && values["dry-run"]) throw new Error("--execute 与 --dry-run 不能同时使用");
  const mode = execute ? "execute" : "dry-run";

  if (command === "review" || command === "review-ref") {
    if (!values.id || values.id.includes(",")) throw new Error("review 请指定单个 --id");
    const [seed] = selectSeeds(values.id);
    const details = [values.status ?? "", values.reason ?? "", values.reviewer ?? ""] as const;
    return withState(dir, true, state => command === "review-ref" ? reviewReference(state, seed.id, ...details)
      : reviewTask(state, seed, ...details, values["confirm-no-watermark"], values.model));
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
  const images = command === "prepare-ref";
  const limit = images ? "max-images" : "max-tasks";
  const max = budget(values[limit] === undefined ? undefined : Number(values[limit]), "--" + limit);
  const base = values["public-ref-base-url"] === undefined ? undefined : publicHttps(values["public-ref-base-url"]);
  if (!values.owner?.trim()) throw new Error(`计划 ${seeds.length} 条样片，请用 --owner <userId|email|username> 指定制作账号以解析渠道`);
  const config = loadServerConfig();
  const pool = new Pool({ ...config.postgres, max: 1, connectionTimeoutMillis: 5000, options: "-c default_transaction_read_only=on" });
  try {
    const { rows } = await pool.query<{ id: string; username: string; role: string }>(
      `SELECT id, username, role FROM suite_workbench.auth_users
       WHERE (id::text = lower($1) OR lower(email) = lower($1) OR lower(username) = lower($1)) AND status = 'active' AND deleted_at IS NULL`,
      [values.owner.trim()],
    ).catch(() => { throw new Error("无法读取制作账号，请检查 PostgreSQL 连接与用户表"); });
    if (rows.length > 1) throw new Error("匹配到多个制作账号，请用 --owner 指定用户 ID");
    const [owner] = rows;
    if (!owner) throw new Error("未找到启用的制作账号，请核对 --owner 用户 ID、邮箱或用户名");
    return await runWithOwnerUserId(owner.id, async () => {
      const settings = new ModelSettings(new PostgresModelSettingsRepository(pool));
      const { minio } = config;
      const summarize = (channel: { source: { channelId: string; channelName: string }; model: string; apiKey: string }, preview: object) => {
        const summary = { mode, owner, channelName: channel.source.channelName, channelId: channel.source.channelId,
          model: channel.model, ...preview, publicMediaStorageEnabled: Boolean(minio.publicEndpoint || base) };
        console.log(JSON.stringify(summary, null, 2).replaceAll(channel.apiKey, "[redacted]"));
      };
      if (images) {
        const channel = await resolveChannel(settings, "image", values["image-model"]);
        if (!channel) throw new Error("该账号没有匹配的生图模型，请检查渠道密钥和 --image-model");
        return withState(dir, execute, async state => {
          summarize(channel, imagePlan(state, seeds, max));
          if (!execute) return;
          const storage = minio.publicEndpoint && !base ? new MinioStorage(new MinioEndpointClient(minio),
            minio.bucket, 3600, undefined, createPublicMediaClient(minio)) : undefined;
          await prepareReferences(state, seeds, owner.id, channel, max, base, storage);
        });
      }
      const channel = await resolveChannel(settings, "video", values.model);
      if (!channel) throw new Error("该账号没有匹配的视频模型，请检查渠道密钥和 --model");
      await withState(dir, execute, async state => {
        summarize(channel, plan(state, seeds, owner.id, channel, max, values.resolution, values["fail-fast"]));
        if (execute) await generate(state, seeds, owner.id, channel, max, provider, media, values.resolution, values["fail-fast"]);
      });
    });
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runSeedCommand(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : "钩子素材处理失败");
  process.exitCode = 1;
});
