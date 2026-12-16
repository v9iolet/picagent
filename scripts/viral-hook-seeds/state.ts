import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hookLibraryManifest, type HookSample } from "@picagent/core/viral-video/hook-library-manifest";
import { atomicWrite, sha256, type Quality } from "./media.js";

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
  stripAudio?: boolean;
  original?: { mediaId: string; sha256: string };
  downloaded?: {
    mediaId: string;
    videoSha256: string;
    audioStripped: boolean;
    audioFadeOut?: { startSeconds: number; endSeconds: number; codec: "aac" };
  };
  qc?: Quality;
  review?: { status: "approved" | "rejected"; reason: string; reviewer: string; at: string; noWatermark: boolean };
  published?: { mediaId: string; at: string };
}

export function isH3(model: string) {
  return /^minimax-h3/i.test(model);
}

export function taskKey(seed: HookSample, model: string) {
  const hash = sha256(JSON.stringify([seed.prompt, seed.referenceUrl ?? null, seed.generateAudio]));
  return [seed.id, seed.version, hash, model].join(":");
}

export function selectSeeds(only?: string) {
  if (only === undefined) return hookLibraryManifest;
  const ids = new Set(only.split(",").map(id => id.trim()));
  const seeds = hookLibraryManifest.filter(seed => ids.has(seed.id));
  if (!seeds.length || seeds.length !== ids.size) throw new Error("请填写清单中的有效钩子 UUID");
  return seeds;
}

export class SeedState {
  constructor(readonly dir: string, readonly tasks: SeedTask[]) {}

  latest(seed: HookSample) {
    for (let i = this.tasks.length - 1; i >= 0; i--) {
      if (this.tasks[i].id === seed.id) return this.tasks[i];
    }
  }

  async save() {
    await atomicWrite(join(this.dir, "state.json"), JSON.stringify({ version: 1, tasks: this.tasks }, null, 2) + "\n");
  }

  async report() {
    const lines = ["# 开头钩子质检", "", "人工核对前三秒的动作、商品位置与衔接，检查水印、文字、变形及口播同步。", ""];
    for (const seed of hookLibraryManifest) {
      const task = this.latest(seed);
      if (!task) continue;
      const { qc, review } = task;
      lines.push(`## ${seed.name}（${seed.id}）`, "", `模型 ${task.model}，任务键 \`${task.key}\``, "");
      if (task.original) lines.push(`[原始下载](${seed.id}/original-${task.original.mediaId}.mp4)`, "");
      if (task.downloaded) {
        const fade = task.downloaded.audioFadeOut;
        const audio = fade ? `AAC 音频在 ${fade.startSeconds}–${fade.endSeconds} 秒淡出，之后静音`
          : task.downloaded.audioStripped ? "已无损去音轨" : "保留原始音频设置";
        lines.push(`[质检视频](${seed.id}/video.mp4) · ${audio}`, "");
      }
      if (qc?.frames) {
        const links = qc.frames.map((time, i) => `[${time}s](${seed.id}/frame-${i + 1}.webp)`);
        lines.push(links.join(" · "), "", `![人工检查水印和乱码](${seed.id}/contact-sheet.webp)`, "");
      }
      if (isH3(task.model)) lines.push(review?.noWatermark ? "审核人已确认无水印。" : "H3 无水印开关，须人工检查水印和乱码。", "");
      if (qc?.passed) {
        lines.push(`技术质检通过，MP4/H.264，容器 ${qc.durationSeconds}s，视频轨 ${qc.trackSeconds}s，${qc.width}×${qc.height}，${qc.size} 字节。`,
          `ffprobe 容器 ${qc.ffprobe.durationSeconds}s，视频轨 ${qc.ffprobe.trackSeconds}s。`,
          "", `![抽帧 ${qc.frameSeconds}s](${seed.id}/cover.webp)`, "");
      } else {
        lines.push(qc ? "未通过，" + qc.reason : task.failed ? "上游失败" : task.providerTaskId ? "待续查或质检" : "提交结果未知，需对账", "");
      }
      if (review) lines.push(`${review.status} · ${review.reviewer} · ${review.reason}`, "");
      lines.push(task.published ? "已发布 " + task.published.mediaId : "未发布", "");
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
  if (state?.version !== 1 || !Array.isArray(state.tasks) ||
    state.tasks.some((task: SeedTask) => !task?.key || !task.id || !task.submitted) ||
    new Set(state.tasks.map((task: SeedTask) => task.key)).size !== state.tasks.length) {
    throw new Error("state.json 无效，请从备份恢复并对账");
  }
  // Older runs could pass without ffprobe. Recheck the saved file, keeping the paid task and its review.
  for (const task of state.tasks) {
    if (task.qc?.passed && !task.qc.ffprobe) delete task.qc;
  }
  return new SeedState(dir, state.tasks);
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

export async function reviewTask(state: SeedState, seed: HookSample, status: string, reason: string, reviewer: string, noWatermark = false) {
  const task = state.latest(seed);
  if (!task || (!task.qc && !task.failed) || task.published) throw new Error("没有可审核的已完成任务");
  if (!["approved", "rejected"].includes(status) || !reason.trim() || !reviewer.trim()) {
    throw new Error("请指定 --status approved|rejected、--reason 和 --reviewer");
  }
  if (status === "approved" && (!task.qc?.passed || task.key !== taskKey(seed, task.model))) {
    throw new Error("仅可通过当前版本且质检合格的样片");
  }
  if (status === "approved" && isH3(task.model) && !noWatermark) {
    throw new Error("请人工检查原片和四帧拼图，确认无水印后加 --confirm-no-watermark");
  }
  task.review = { status: status === "approved" ? status : "rejected", reason, reviewer,
    noWatermark: status === "approved" && noWatermark, at: new Date().toISOString() };
  await state.save();
}
