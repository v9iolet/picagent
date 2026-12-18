import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { defaultVideoOptions, isGrokVideo, isWan30 } from "@picagent/shared/model-settings";
import { isSubmissionRejectionStatus } from "@picagent/core/providers/vibeapi-video-provider";
import { buildVideoSubmitBody, VideoProviderError } from "@picagent/core/providers/video-protocol";
import type { VideoChannel, VideoProvider } from "@picagent/core/types";
import type { HookSample } from "@picagent/core/viral-video/hook-library-manifest";
import { atomicWrite, inspectAndCover, prepareVideo, requireFfmpeg, sha256 } from "./media.js";
import { localImageDataUri, referenceUrl, verifyReference } from "./reference.js";
import { budget, isH3, modelSlug, taskKey, type SeedState, type SeedTask } from "./state.js";

export { budget };

function refused(task: SeedTask) {
  return task.failed && !task.providerTaskId && task.confirmedUnaccepted === true;
}

function rejectedStatus(error: unknown) {
  if (!error || typeof error !== "object" || !("status" in error)) return;
  if (("providerTaskId" in error && error.providerTaskId) || ("hasTaskId" in error && error.hasTaskId)) return;
  if ("confirmedUnaccepted" in error && error.confirmedUnaccepted === true && isSubmissionRejectionStatus(error.status)) {
    return error.status;
  }
}

// Never copy free-form messages, URLs or credentials from the gateway into reports.
function safeCode(code: string | undefined, channel: VideoChannel) {
  if (!code || !/^[a-z0-9_][a-z0-9_.-]{0,63}$/i.test(code) || /^sk-/i.test(code)) return;
  if (channel.apiKey && code.includes(channel.apiKey)) return;
  return code;
}

function request(channel: VideoChannel, seed: HookSample, resolution: string, url: string) {
  return {
    channel, prompt: seed.prompt, durationSeconds: 5, aspectRatio: seed.aspectRatio, resolution,
    images: [url], videos: [], generateAudio: seed.generateAudio,
  };
}

export function plan(state: SeedState, seeds: HookSample[], ownerUserId: string, channel: VideoChannel, max = 24,
  requestedResolution?: string, failFast = false) {
  const options = channel.videoOptions ?? defaultVideoOptions(channel.model);
  const h3 = isH3(channel.model);
  const grok = isGrokVideo(channel.model);
  const resolutions = grok ? options.resolutions.filter(r => r !== "1080p") : options.resolutions;
  const resolution = requestedResolution ?? ["1080p", "768P", "720p", "480p"].find(r => resolutions.includes(r)) ?? "1080p";
  const supports = {
    "5s": options.durations.includes(5), "9:16": options.aspectRatios.includes("9:16"),
    resolution: resolutions.includes(resolution) ? resolution : null,
    audioToggle: options.supportsAudioToggle && !h3, watermarkToggle: !h3 && !grok && !isWan30(channel.model),
  };
  const blockers = state.tasks.filter(task => !task.providerTaskId && !task.failed)
    .map(task => `${task.id} (${task.model}) 提交结果未知，请先对账并补录 providerTaskId`);
  if (!supports["5s"] || !supports["9:16"] || !supports.resolution) {
    blockers.push(`渠道不支持所需的 5s、9:16 或 ${resolution}`);
  }
  let expectedTasks = 0, resumeTasks = 0;
  for (const seed of seeds) {
    try { referenceUrl(state, seed, options.requiresPublicMediaUrl); }
    catch (error) { blockers.push((error as Error).message); }
    const task = state.latest(seed, channel.model);
    const key = taskKey(seed, channel.model, state.productImages[seed.id]?.sha256 ?? "");
    if (!task || task.key !== key) {
      if (task && (task.review?.status !== "rejected" || state.tasks.some(t => t.key === key))) {
        blockers.push(seed.id + " 该模型已有其他版本，须先退回并使用新版本");
      } else expectedTasks++;
    } else if (task.ownerUserId !== ownerUserId || task.channelId !== channel.source.channelId ||
      task.endpointHash !== sha256(channel.baseUrl)) {
      blockers.push(seed.id + " 与原提交账号或渠道不一致");
    } else if (failFast && task.failed) blockers.push(seed.id + " 此版本已失败，--fail-fast 禁止重复提交");
    else if (refused(task) && !task.review) expectedTasks++;
    else if (task.providerTaskId && !task.qc && !task.failed) resumeTasks++;
  }
  const history = state.tasks.filter(t => !refused(t)).length;
  if (history + expectedTasks > budget(max)) blockers.push("预计累计任务超过预算，请缩小 --only 范围");
  return { selected: seeds.length, expectedTasks, resumeTasks, history, maxTasks: max,
    supports, resolutions, requiresPublicMediaUrl: options.requiresPublicMediaUrl,
    manualWatermarkCheck: !supports.watermarkToggle, failFast, blockers };
}

async function download(provider: VideoProvider, channel: VideoChannel, providerTaskId: string) {
  const signal = AbortSignal.timeout(20 * 60_000);
  for (;;) {
    const result = await provider.queryTask({ providerTaskId, channel, signal });
    if (result.status === "failed") {
      const code = safeCode(result.errorCode, channel);
      return { failureReason: code ? "上游失败: " + code : "上游失败" };
    }
    if (result.status === "completed") {
      return provider.downloadVideo({ providerTaskId, channel, downloadUrl: result.downloadUrl });
    }
    await wait(12_000, undefined, { signal });
  }
}

export async function generate(state: SeedState, seeds: HookSample[], ownerUserId: string, channel: VideoChannel,
  max: number, provider: VideoProvider, media = { requireFfmpeg, prepareVideo, inspectAndCover }, requestedResolution?: string, failFast = false) {
  const preview = plan(state, seeds, ownerUserId, channel, max, requestedResolution, failFast);
  const resolution = preview.supports.resolution;
  if (preview.blockers.length || !resolution) throw new Error(preview.blockers.join("；"));
  if (!preview.expectedTasks && !preview.resumeTasks) return;
  const requests = await Promise.all(seeds.map(async seed => {
    // Retrieving an accepted video must not depend on reading the original upload again.
    const task = state.latest(seed, channel.model);
    if (task?.providerTaskId && state.matches(seed, task)) return;
    const url = referenceUrl(state, seed, preview.requiresPublicMediaUrl);
    const payload = request(channel, seed, resolution, url ?? await localImageDataUri(state, seed.id));
    buildVideoSubmitBody(payload);
    return { payload, url };
  }));
  await media.requireFfmpeg();
  for (const [index, seed] of seeds.entries()) {
    const key = taskKey(seed, channel.model, state.productImages[seed.id].sha256);
    let task: SeedTask | undefined = state.latest(seed, channel.model);
    const stripAudio = !seed.generateAudio && !preview.supports.audioToggle;
    if (task?.key !== key || (refused(task) && !task.review)) {
      const { payload, url } = requests[index]!;
      if (url) await verifyReference(state, seed.id, url);
      const submitted = new Date().toISOString();
      if (task?.key !== key) {
        task = { key, id: seed.id, ownerUserId, channelId: channel.source.channelId, endpointHash: sha256(channel.baseUrl),
          model: channel.model, submitted };
        state.tasks.push(task);
      } else task.submitted = submitted;
      // A confirmed refusal can reuse the slot. Clear it durably before retrying the POST.
      delete task.failed;
      delete task.failureReason;
      delete task.confirmedUnaccepted;
      task.resolution = resolution;
      task.stripAudio = stripAudio;
      await state.save();
      try {
        const result = await provider.submitTask(payload);
        if (!result.providerTaskId?.trim() || /[?#]/.test(result.providerTaskId)) throw new Error();
        task.providerTaskId = result.providerTaskId;
        await state.save();
      } catch (error) {
        const status = rejectedStatus(error);
        const code = error instanceof VideoProviderError ? safeCode(error.code, channel) : undefined;
        const detail = code ? " (" + code + ")" : "";
        if (!task.providerTaskId && status) {
          task.failed = true;
          task.confirmedUnaccepted = true;
          task.failureReason = "HTTP " + status + " 未受理";
          await state.save();
          throw new Error(seed.id + " " + task.failureReason + detail + (failFast ? "" : "，可稍后重试"));
        }
        const http = error instanceof VideoProviderError && error.status ? " HTTP " + error.status : "";
        throw new Error(`${seed.id} (${channel.model})${http}${detail} 提交结果未知，请先对账，勿重复提交`);
      }
    }
    if (task.qc || task.failed) continue;
    if (!task.providerTaskId) throw new Error(seed.id + " 缺少任务 ID，请先对账");
    const dir = join(state.dir, seed.id, modelSlug(channel.model));
    if (!task.downloaded && !task.original) {
      const video = await download(provider, channel, task.providerTaskId).catch(() => {
        throw new Error(seed.id + " 查询或下载中断，重跑可续查");
      });
      if ("failureReason" in video) {
        task.failed = true;
        task.failureReason = video.failureReason;
        await state.save();
        if (failFast) throw new Error(seed.id + " " + task.failureReason);
        continue;
      }
      await mkdir(dir, { recursive: true });
      // Keep the exact download for each paid attempt, including rejected versions.
      const mediaId = randomUUID();
      await atomicWrite(join(dir, `original-${mediaId}.mp4`), video.bytes);
      task.original = { mediaId, sha256: sha256(video.bytes) };
      await state.save();
    }
    if (!task.downloaded) {
      if (!task.original) throw new Error("缺少视频原件");
      const audioStripped = task.stripAudio ?? stripAudio;
      const prepared = await media.prepareVideo(dir, task.original, audioStripped);
      task.downloaded = { mediaId: task.original.mediaId, ...prepared, audioStripped };
      await state.save();
    }
    task.qc = await media.inspectAndCover(dir, task.downloaded.videoSha256, seed.revealAtMs, seed.generateAudio);
    await state.save();
    await state.report();
  }
}
