import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hookLibraryManifest, type HookSample } from "@picagent/core/viral-video/hook-library-manifest";
import { atomicWrite, sha256, type Quality } from "./media.js";

interface Review {
  status: "approved" | "rejected";
  reason: string;
  reviewer: string;
  at: string;
}

export interface ProductImage {
  mediaId: string;
  sha256: string;
  width: number;
  height: number;
  model: string;
  channelId: string;
  submitted: string;
  hasPublicUrl: boolean;
  publicUrlHost?: string;
  review?: Review;
}

export interface ImageAttempt {
  id: string;
  mediaId: string;
  ownerUserId: string;
  submitted: string;
  status: "pending" | "completed" | "failed";
}

export interface SeedTask {
  key: string;
  id: string;
  ownerUserId: string;
  channelId: string;
  endpointHash: string;
  model: string;
  submitted: string;
  providerTaskId?: string;
  failed?: boolean;
  failureReason?: string;
  confirmedUnaccepted?: true;
  resolution?: string;
  stripAudio?: boolean;
  original?: { mediaId: string; sha256: string };
  downloaded?: {
    mediaId: string;
    videoSha256: string;
    audioStripped: boolean;
    videoTranscoded: boolean;
  };
  qc?: Quality;
  review?: Review & { noWatermark: boolean };
  published?: { mediaId: string; at: string };
}

export function budget(value = 24, flag = "--max-tasks") {
  if (!Number.isInteger(value) || value < 1 || value > 72) throw new Error(flag + " 必须为 1–72 的整数");
  return value;
}

export function isH3(model: string) {
  return /^minimax-h3/i.test(model);
}

export function modelSlug(model: string) {
  if (/^[a-z0-9][a-z0-9_.-]{0,119}$/.test(model) && !model.includes("..")) return model;
  // Hash unsafe names, including mixed case on case-insensitive filesystems.
  return "_" + sha256(model);
}

export function taskKey(seed: HookSample, model: string, imageHash: string) {
  return sha256(JSON.stringify([seed.id, seed.version, seed.prompt, imageHash, seed.generateAudio, model]));
}

export function selectSeeds(only?: string) {
  if (only === undefined) return hookLibraryManifest;
  const ids = new Set(only.split(",").map(id => id.trim()));
  const seeds = hookLibraryManifest.filter(seed => ids.has(seed.id));
  if (!seeds.length || seeds.length !== ids.size) throw new Error("请填写清单中的有效钩子 UUID");
  return seeds;
}

export class SeedState {
  constructor(readonly dir: string, readonly tasks: SeedTask[], readonly productImages: Record<string, ProductImage> = {},
    readonly imageAttempts: ImageAttempt[] = []) {}

  models(seed: HookSample) {
    return new Set(this.tasks.filter(t => t.id === seed.id).map(t => t.model));
  }

  matches(seed: HookSample, task: SeedTask) {
    const image = this.productImages[seed.id];
    return image?.review?.status === "approved" && task.key === taskKey(seed, task.model, image.sha256);
  }

  latest(seed: HookSample, model: string) {
    for (let i = this.tasks.length - 1; i >= 0; i--) {
      if (this.tasks[i].id === seed.id && this.tasks[i].model === model) return this.tasks[i];
    }
  }

  async save() {
    const data = { version: 1, tasks: this.tasks, productImages: this.productImages, imageAttempts: this.imageAttempts };
    await atomicWrite(join(this.dir, "state.json"), JSON.stringify(data, null, 2) + "\n");
  }

  async report() {
    const lines = ["# 开头钩子质检", "", "人工核对前三秒的动作、商品位置与衔接，检查水印、文字、变形及口播同步。", ""];
    for (const seed of hookLibraryManifest) {
      const image = this.productImages[seed.id];
      const models = this.models(seed);
      if (!image && !models.size) continue;
      lines.push(`## ${seed.code} ${seed.name}（${seed.id}）`, "");
      if (image) lines.push(`[商品定妆图](${seed.id}/product.png) · ${image.review?.status ?? "待审核"}`, "");
      lines.push(`计划切镜 ${seed.cutCount} 次`, "", "台词 " + (seed.spokenLine ?? "无口播"), "", "音效 " + seed.soundCue, "");
      for (const model of models) {
        const task = this.latest(seed, model)!;
        const { qc, review } = task;
        const path = seed.id + "/" + modelSlug(model);
        lines.push(`### 模型 ${model}`, "");
        if (task.original) lines.push(`[原始下载](${path}/original-${task.original.mediaId}.mp4)`, "");
        if (task.downloaded) {
          const transcode = task.downloaded.videoTranscoded ? "已转码 H.264" : "未转码";
          lines.push(`[质检视频](${path}/video.mp4) · ${transcode} · ${task.downloaded.audioStripped ? "已去音轨" : "保留音轨"}`, "");
        }
        if (qc?.frames) {
          const links = qc.frames.map((time, i) => `[${time}s](${path}/frame-${i + 1}.webp)`);
          lines.push(links.join(" · "), "", `![人工检查水印和乱码](${path}/contact-sheet.webp)`, "");
        }
        if (isH3(task.model)) lines.push(review?.noWatermark ? "审核人已确认无水印。" : "H3 无水印开关，须人工检查水印和乱码。", "");
        if (qc?.volume) lines.push(`平均音量 ${qc.volume.mean} dB，峰值 ${qc.volume.max} dB。`, "");
        if (qc?.passed) {
          lines.push(`技术质检通过，MP4/H.264，容器 ${qc.durationSeconds}s，视频轨 ${qc.trackSeconds}s，${qc.width}×${qc.height}，${qc.size} 字节。`,
            `ffprobe 容器 ${qc.ffprobe.durationSeconds}s，视频轨 ${qc.ffprobe.trackSeconds}s。`,
            "", `![抽帧 ${qc.frameSeconds}s](${path}/cover.webp)`, "");
        } else {
          lines.push(qc ? "未通过，" + qc.reason : task.failed ? task.failureReason ?? "上游失败" : task.providerTaskId ? "待续查或质检" : "提交结果未知，需对账", "");
        }
        if (review) lines.push(`${review.status} · ${review.reviewer} · ${review.reason}`, "");
        lines.push(task.published ? "已发布 " + task.published.mediaId : "未发布", "");
      }
    }
    await atomicWrite(join(this.dir, "qc-report.md"), lines.join("\n"));
  }
}

async function load(dir: string) {
  const raw = await readFile(join(dir, "state.json"), "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (raw === null) return new SeedState(dir, []);
  const state = JSON.parse(raw);
  if (!state || (state.imageAttempts !== undefined && (!Array.isArray(state.imageAttempts) ||
    state.imageAttempts.some((a: ImageAttempt) => !a?.id || !["completed", "pending", "failed"].includes(a.status)))) ||
    state.version !== 1 || !Array.isArray(state.tasks) ||
    (state.productImages !== undefined && (!state.productImages || typeof state.productImages !== "object" ||
      Array.isArray(state.productImages))) ||
    state.tasks.some((task: SeedTask) => !task?.key || !task.id || !task.submitted ||
      typeof task.model !== "string" || !task.model.trim()) ||
    new Set(state.tasks.map((task: SeedTask) => task.key)).size !== state.tasks.length) {
    throw new Error("state.json 无效，请从备份恢复并对账");
  }
  // Older runs could pass without ffprobe. Recheck the saved file, keeping the paid task and its review.
  for (const task of state.tasks) {
    if (task.qc?.passed && !task.qc.ffprobe) delete task.qc;
    // Old HTTP refusals were inferred from status alone and need reconciliation before retrying.
    if (!task.providerTaskId && task.failed && task.failureReason?.startsWith("HTTP ") && task.confirmedUnaccepted !== true) {
      delete task.failed;
      delete task.failureReason;
    }
  }
  return new SeedState(dir, state.tasks, state.productImages, state.imageAttempts);
}

// All writers hold the same lock from budget check through persistence. Never steal a stale lock.
export async function withState<T>(dir: string, write: boolean, run: (state: SeedState) => Promise<T>) {
  if (!write) return run(await load(dir));
  await mkdir(dir, { recursive: true });
  const lock = join(dir, "state.lock");
  await writeFile(lock, String(process.pid), { flag: "wx" }).catch(error => {
    if (error.code === "EEXIST") throw new Error("状态已锁定，请核对 state.lock 的进程已退出后再清理锁文件");
    throw error;
  });
  try {
    const state = await load(dir);
    try { return await run(state); }
    finally { await state.report(); }
  } finally { await unlink(lock); }
}

export function reviewDetails(status: string, reason: string, reviewer: string): Review {
  if ((status !== "approved" && status !== "rejected") || !reason.trim() || !reviewer.trim() ||
    /https?:\/\//i.test(reason + reviewer)) {
    throw new Error("请指定 --status approved|rejected、--reason 和 --reviewer，审核信息不得包含链接");
  }
  return { status, reason, reviewer, at: new Date().toISOString() };
}

export async function reviewTask(state: SeedState, seed: HookSample, status: string, reason: string, reviewer: string,
  noWatermark = false, model?: string) {
  const models = [...state.models(seed)];
  if (!model && models.length > 1) throw new Error("存在多个视频模型，请用 --model 指明审核对象");
  const task = state.latest(seed, model ?? models[0]);
  if (!task || (!task.qc && !task.failed) || task.published) throw new Error("没有可审核的已完成任务");
  const review = reviewDetails(status, reason, reviewer);
  if (status === "approved" && (!task.qc?.passed || !state.matches(seed, task))) {
    throw new Error("仅可通过当前版本且质检合格的样片");
  }
  if (status === "approved" && isH3(task.model) && !noWatermark) {
    throw new Error("请人工检查原片和五帧拼图，确认无水印后加 --confirm-no-watermark");
  }
  task.review = { ...review, noWatermark: status === "approved" && noWatermark };
  await state.save();
}
