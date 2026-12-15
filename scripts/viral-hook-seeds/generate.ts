import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { defaultVideoOptions } from "@picagent/shared/model-settings";
import { buildVideoSubmitBody } from "@picagent/core/providers/video-protocol";
import type { VideoChannel, VideoProvider } from "@picagent/core/types";
import type { HookSample } from "@picagent/core/viral-video/hook-library-manifest";
import { atomicWrite, inspectAndCover, requireFfmpeg, sha256 } from "./media.js";
import { taskKey, type SeedState, type SeedTask } from "./state.js";

export const hardLimit = 24;
export function budget(value = hardLimit) {
  if (!Number.isInteger(value) || value < 1 || value > hardLimit) throw new Error("--max-tasks 必须为 1–24 的整数");
  return value;
}

function request(channel: VideoChannel, seed: HookSample) {
  return {
    channel, prompt: seed.prompt, durationSeconds: 5, aspectRatio: seed.aspectRatio, resolution: "720p",
    images: seed.referenceUrl ? [seed.referenceUrl] : [], videos: [], generateAudio: seed.generateAudio,
  };
}

export function plan(state: SeedState, seeds: HookSample[], ownerUserId: string, channel: VideoChannel, max = hardLimit) {
  const options = channel.videoOptions ?? defaultVideoOptions(channel.model);
  const supports = {
    "5s": options.durations.includes(5), "9:16": options.aspectRatios.includes("9:16"),
    "720p": options.resolutions.includes("720p") && !/^minimax-h3/i.test(channel.model),
    audioToggle: options.supportsAudioToggle && !/^minimax-h3/i.test(channel.model),
  };
  const blockers = state.tasks.filter(task => !task.providerTaskId && !task.failed)
    .map(task => task.id + " 提交结果未知，请先对账并补录 providerTaskId");
  if (!Object.values(supports).every(Boolean)) blockers.push("渠道不支持所需的 5s、9:16、720p 或音频开关");
  let expectedTasks = 0, resumeTasks = 0;
  for (const seed of seeds) {
    const task = state.latest(seed);
    const key = taskKey(seed, channel.model);
    if (!task || task.key !== key) {
      if (task && (task.review?.status !== "rejected" || state.tasks.some(t => t.key === key))) {
        blockers.push(seed.id + " 已有其他版本或模型，须先退回并使用新版本");
      } else expectedTasks++;
    } else if (task.ownerUserId !== ownerUserId || task.channelId !== channel.source.channelId ||
      task.endpointHash !== sha256(channel.baseUrl)) {
      blockers.push(seed.id + " 与原提交账号或渠道不一致");
    } else if (task.providerTaskId && !task.qc && !task.failed) resumeTasks++;
  }
  if (state.tasks.length + expectedTasks > budget(max)) blockers.push("预计累计任务超过预算，请缩小 --only 范围");
  return { selected: seeds.length, expectedTasks, resumeTasks, history: state.tasks.length, maxTasks: max,
    supports, resolutions: options.resolutions, requiresPublicMediaUrl: options.requiresPublicMediaUrl, blockers };
}

async function download(provider: VideoProvider, channel: VideoChannel, providerTaskId: string) {
  const signal = AbortSignal.timeout(20 * 60_000);
  for (;;) {
    const result = await provider.queryTask({ providerTaskId, channel, signal });
    if (result.status === "failed") return null;
    if (result.status === "completed") {
      return provider.downloadVideo({ providerTaskId, channel, downloadUrl: result.downloadUrl });
    }
    await wait(12_000, undefined, { signal });
  }
}

export async function generate(state: SeedState, seeds: HookSample[], ownerUserId: string, channel: VideoChannel,
  max: number, provider: VideoProvider, media = { requireFfmpeg, inspectAndCover }) {
  const preview = plan(state, seeds, ownerUserId, channel, max);
  if (preview.blockers.length) throw new Error(preview.blockers.join("；"));
  if (!preview.expectedTasks && !preview.resumeTasks) return;
  // Validate the exact protocol payload, including optional references, before spending any budget.
  for (const seed of seeds) buildVideoSubmitBody(request(channel, seed));
  await media.requireFfmpeg();
  for (const seed of seeds) {
    const key = taskKey(seed, channel.model);
    let task: SeedTask | undefined = state.latest(seed);
    if (task?.key !== key) {
      if (state.tasks.length >= budget(max)) throw new Error("累计任务已达上限");
      task = { key, id: seed.id, ownerUserId, channelId: channel.source.channelId, endpointHash: sha256(channel.baseUrl),
        model: channel.model, submitted: new Date().toISOString() };
      // A lost POST response may still be billable. Reserve the slot before calling the provider.
      state.tasks.push(task);
      await state.save();
      try {
        const result = await provider.submitTask(request(channel, seed));
        task.providerTaskId = result.providerTaskId;
        await state.save();
      } catch {
        throw new Error(seed.id + " 提交结果未知，请先对账，勿重复提交");
      }
    }
    if (task.qc || task.failed) continue;
    if (!task.providerTaskId) throw new Error(seed.id + " 缺少任务 ID，请先对账");
    const dir = join(state.dir, seed.id);
    if (!task.downloaded) {
      const video = await download(provider, channel, task.providerTaskId).catch(() => {
        throw new Error(seed.id + " 查询或下载中断，重跑可续查");
      });
      if (!video) {
        task.failed = true;
        await state.save();
        continue;
      }
      await mkdir(dir, { recursive: true });
      await atomicWrite(join(dir, "video.mp4"), video.bytes);
      task.downloaded = { mediaId: randomUUID(), videoSha256: sha256(video.bytes) };
      await state.save();
    }
    task.qc = await media.inspectAndCover(dir, task.downloaded.videoSha256, seed.revealAtMs);
    await state.save();
    await state.report();
  }
}
