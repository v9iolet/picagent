// pnpm exec tsx --conditions=development scripts/publish-hybrid-hook-library-v2.ts [--dry-run | --execute]
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { loadServerConfig } from "@picagent/core/config";
import { MinioEndpointClient, MinioStorage } from "@picagent/core/storage/minio-storage";
import { hookLibraryManifest } from "@picagent/core/viral-video/hook-library-manifest";
import { workspacePath } from "@picagent/core/workspace-path";
import { hookMetadataPatchSchema, type HookRecord } from "@picagent/shared/viral-video-hooks";
import { atomicWrite, inspectAndCover, inspectVideo, requireFfmpeg, sha256 } from "./viral-hook-seeds/media.js";
import { artifacts, oldHookIds, upload } from "./viral-hook-seeds/publish.js";
import { retiredHooks } from "./viral-hook-seeds/retired-hooks.js";
import { transitionalHooks } from "./viral-hook-seeds/transitional-hooks.js";

// Pin the two reviewed cuts independently of later prompt versions and generation attempts.
const seedance = new Map([
  ["87512e5b-80d6-4c5a-a2ac-e76b2c969b9e", {
    mediaId: "5af37add-dee1-4dcb-bac0-49992f7adaa8",
    video: "588c9cc2bad10a32dabbdf93c574a931841c1524befab4e6b158eee21a4281dc",
    cover: "50cc3a10eab4122607e92f9b592f64b1d8d12db898ac222b2640f2433465ed60",
  }],
  ["1706abde-8f83-4b84-8e7e-aba978ff8cb9", {
    mediaId: "b707bf2e-23bf-4679-b2f0-a5846f20bc9c",
    video: "27e257d3e5a00e1447388fe43e665c20a4bbd5764bc0c64f01621d1e7b735372",
    cover: "9365705ee62c8e733842e83670ad674a58c4e7185f6bfb2c7672fb83eaad76de",
  }],
]);

function mediaIdFromHash(hash: string) {
  const bytes = Buffer.from(hash.slice(0, 32), "hex");
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return bytes.toString("hex").replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
}

async function normalize(seed: typeof transitionalHooks[number], dir: string) {
  const source = workspacePath("var", "designkit-hook-research", "mp4", Number(seed.code.slice(1)) + ".mp4");
  const bytes = await readFile(source);
  if (sha256(bytes) !== seed.sourceSha256) throw new Error(seed.code + " 原片 SHA-256 不符");
  const target = join(dir, "video.mp4");
  const trim = ["M151", "M05"].includes(seed.code);
  if (!trim && !["M04", "M16", "M144"].includes(seed.code)) return atomicWrite(target, bytes);
  const codec = trim
    ? ["-t", "5.95", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17", "-c:a", "aac", "-b:a", "128k"]
    : ["-c", "copy"];
  await promisify(execFile)(process.env.FFMPEG_PATH?.trim() || "ffmpeg",
    ["-nostdin", "-v", "error", "-i", source, ...codec, "-movflags", "+faststart", "-brand", "isom", target],
    { timeout: 180_000 });
}

const seeds = [...hookLibraryManifest.filter(h => seedance.has(h.id)), ...transitionalHooks]
  .sort((a, b) => a.sortOrder - b.sortOrder);

async function prepare(seed: typeof seeds[number], root: string) {
  const { id, name, categoryCode, intro, sortOrder, techniques, productCategories, requiredFeatures,
    compatibleTypes, revealAtMs, markets, languages, speechMode } = seed;
  const pinned = seedance.get(id);
  const archive = workspacePath("var", "viral-hook-seeds", id, pinned ? "doubao-seedance-2-5-260628" : "transitional-designkit");
  const dir = join(root, id);
  await mkdir(dir);
  if ("sourceSha256" in seed) await normalize(seed, dir);
  else await atomicWrite(join(dir, "video.mp4"), await readFile(join(archive, "video.mp4")));
  const bytes = await readFile(join(dir, "video.mp4"));
  const hash = sha256(bytes);
  const { width, height, durationSeconds } = inspectVideo(bytes);
  if (pinned && hash !== pinned.video) throw new Error(seed.code + " 成片 SHA-256 不符");
  const qc = await inspectAndCover(dir, hash, revealAtMs, true);
  if (!qc.passed) throw new Error(seed.code + " " + qc.reason);
  // The reviewed Seedance cover stays authoritative, even if the local WebP encoder changes.
  if (pinned) {
    const cover = await readFile(join(archive, "cover.webp"));
    if (sha256(cover) !== pinned.cover) throw new Error(seed.code + " 封面 SHA-256 不符");
    await atomicWrite(join(dir, "cover.webp"), cover);
  }
  const mediaId = pinned?.mediaId ?? mediaIdFromHash(hash);
  const row = {
    id, name, categoryCode, intro, sortOrder, techniques, productCategories, requiredFeatures,
    compatibleTypes, revealAtMs, markets, languages, speechMode, aspectRatio: "9:16",
    videoObjectKey: `viral-hooks/${mediaId}/video.mp4`, coverObjectKey: `viral-hooks/${mediaId}/cover.webp`,
    videoSourceKind: "upload", isBuiltin: true, externalVideoUrl: null, externalCoverUrl: null,
    width, height, durationSeconds, createdAt: "2026-12-18T04:30:00.000Z",
  } satisfies HookRecord;
  hookMetadataPatchSchema.parse(row);
  console.log(seed.code, durationSeconds, width, height, qc.volume?.max, "dB", mediaId);
  return { row, dir, archive, pinned, hash, coverHash: pinned?.cover ?? qc.coverSha256 };
}

async function main(args: string[]) {
  if (args.length > 1 || args.some(arg => !["--dry-run", "--execute"].includes(arg))) {
    throw new Error("仅支持 --dry-run 或 --execute");
  }
  await requireFfmpeg();
  const root = await mkdtemp(join(tmpdir(), "hook-070-"));
  try {
    const items = [];
    for (const seed of seeds) items.push(await prepare(seed, root));
    const rows = items.map(item => item.row);
    if (rows.length !== 18 || new Set(rows.map(row => row.videoObjectKey)).size !== 18) throw new Error("素材缺失或重复");
    if (!args.includes("--execute")) return console.log("dry-run 通过，未归档或发布");
    const { minio } = loadServerConfig();
    if (!["localhost", "127.0.0.1", "::1"].includes(minio.endPoint) || minio.bucket !== "picagent-suite-workbench") {
      throw new Error("请检查本机 MinIO 地址和桶名");
    }
    const storage = new MinioStorage(new MinioEndpointClient(minio), minio.bucket);
    for (const { row, dir, archive, pinned, hash, coverHash } of items) {
      if (!pinned) {
        await mkdir(archive, { recursive: true });
        for (const file of await readdir(dir)) await atomicWrite(join(archive, file), await readFile(join(dir, file)));
      }
      await upload(storage, row.videoObjectKey, "video/mp4", await readFile(join(dir, "video.mp4")), hash);
      await upload(storage, row.coverObjectKey, "image/webp", await readFile(join(dir, "cover.webp")), coverHash);
    }
    const { ts, sql } = artifacts(rows, [...oldHookIds, ...retiredHooks.keys()]);
    await atomicWrite(workspacePath("packages/core/src/viral-video/hook-seeds.ts"), ts, 0o644);
    await atomicWrite(workspacePath("db/migrations/070_viral_video_hook_library_v2.sql"), sql, 0o644);
    console.log(minio.bucket, rows.length * 2, "个对象已回读校验，已生成种子与迁移");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

await main(process.argv.slice(2));
