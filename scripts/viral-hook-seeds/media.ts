import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { parseHookVideo, readHookSeedTrack } from "@picagent/core/viral-video/hook-media";

const run = promisify(execFile);
const ffmpeg = () => process.env.FFMPEG_PATH?.trim() || "ffmpeg";
const ffprobe = () => process.env.FFPROBE_PATH?.trim() || "ffprobe";
export function sha256(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function atomicWrite(path: string, data: Buffer | string) {
  const tmp = path + "." + process.pid + ".tmp";
  await writeFile(tmp, data, { mode: 0o600, flush: true });
  await rename(tmp, path);
}

export async function requireFfmpeg() {
  try { await run(ffmpeg(), ["-version"], { timeout: 10_000 }); }
  catch { throw new Error("无法运行 ffmpeg，请检查 FFMPEG_PATH 或 PATH"); }
  if (process.env.FFPROBE_PATH?.trim()) {
    try { await run(ffprobe(), ["-version"], { timeout: 10_000 }); }
    catch { throw new Error("无法运行指定的 FFPROBE_PATH"); }
  }
}

export async function prepareVideo(dir: string, original: { mediaId: string; sha256: string }, stripAudio: boolean) {
  const source = join(dir, `original-${original.mediaId}.mp4`);
  const target = join(dir, "video.mp4");
  const bytes = await readFile(source);
  if (sha256(bytes) !== original.sha256) throw new Error("原始下载 SHA-256 不符，请恢复原文件");
  if (!stripAudio) {
    await atomicWrite(target, bytes);
    return original.sha256;
  }
  const tmp = join(dir, "silent.tmp.mp4");
  try {
    await run(ffmpeg(), [
      "-nostdin", "-v", "error", "-y", "-i", source, "-map", "0:v", "-c:v", "copy", "-an", tmp,
    ], { timeout: 60_000 }).catch(() => { throw new Error("ffmpeg 去音轨失败，已保留原片，可重跑继续处理"); });
    await rename(tmp, target);
    return sha256(await readFile(target));
  } finally { await rm(tmp, { force: true }); }
}

function checkDuration(label: string, seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 4 || seconds > 6) {
    throw new Error(`${label}时长 ${seconds}s 不在 4.000–6.000s 内`);
  }
}

function metadata(bytes: Buffer) {
  return { ...parseHookVideo(bytes), trackSeconds: readHookSeedTrack(bytes), size: bytes.length };
}

function checkMetadata(meta: ReturnType<typeof metadata>) {
  checkDuration("容器", meta.durationSeconds);
  checkDuration("视频轨", meta.trackSeconds);
  const { width, height } = meta;
  if (width < 720 || height < 1280 || width * 16 !== height * 9) {
    throw new Error(`画面 ${width}×${height} 不满足 9:16 且至少 720×1280`);
  }
  return meta;
}

export function inspectVideo(bytes: Buffer) {
  return checkMetadata(metadata(bytes));
}

async function probe(path: string, meta: ReturnType<typeof inspectVideo>) {
  const output = await run(ffprobe(), [
    "-v", "error", "-select_streams", "v:0", "-show_format", "-show_streams", "-of", "json", path,
  ], { timeout: 30_000 }).catch(error => {
    if (error.code === "ENOENT" && !process.env.FFPROBE_PATH?.trim()) return null;
    throw new Error("ffprobe 无法读取视频");
  });
  if (!output) return null;
  const { format, streams: [video] } = JSON.parse(output.stdout);
  if (video?.codec_name !== "h264") throw new Error("ffprobe 未检测到 H.264 视频轨");
  const rotated = Math.abs(Number(video.tags?.rotate)) === 90 ||
    video.side_data_list?.some((s: { rotation?: number }) => Math.abs(s.rotation ?? 0) === 90);
  const [w, h] = rotated ? [video.height, video.width] : [video.width, video.height];
  if (w !== meta.width || h !== meta.height || (video.sample_aspect_ratio && video.sample_aspect_ratio !== "1:1")) {
    throw new Error("ffprobe 视频轨尺寸或像素比例与容器不符");
  }
  const durationSeconds = Number(format.duration), trackSeconds = Number(video.duration);
  checkDuration("ffprobe 容器", durationSeconds);
  checkDuration("ffprobe 视频轨", trackSeconds);
  return { durationSeconds, trackSeconds };
}

async function frame(path: string, time: number) {
  const { stdout } = await run(ffmpeg(), [
    "-nostdin", "-v", "error", "-ss", String(time), "-i", path, "-frames:v", "1",
    "-vf", "scale=-2:1280", "-f", "image2pipe", "-vcodec", "png", "pipe:1",
  ], { encoding: "buffer", maxBuffer: 12 * 1024 ** 2, timeout: 30_000 }).catch(() => {
    throw new Error(`ffmpeg 抽帧失败（${time}s）`);
  });
  if (!stdout.length) throw new Error(`未取到 ${time}s 画面`);
  return stdout;
}

async function contactSheet(dir: string, path: string, duration: number) {
  const times = [0.2, 1.5, 2.9, Number((duration - 0.2).toFixed(6))];
  const images = [];
  for (const [i, time] of times.entries()) {
    // Keep the entire frame, including corners and edges where watermarks can appear.
    const input = await sharp(await frame(path, time)).resize(720, 1280, { fit: "contain" }).webp({ lossless: true }).toBuffer();
    await atomicWrite(join(dir, `frame-${i + 1}.webp`), input);
    images.push({ input, left: i * 720, top: 0 });
  }
  const sheet = await sharp({ create: { width: 2880, height: 1280, channels: 3, background: "black" } })
    .composite(images).webp({ lossless: true }).toBuffer();
  await atomicWrite(join(dir, "contact-sheet.webp"), sheet);
  return times;
}

export async function inspectAndCover(dir: string, videoHash: string, revealAtMs: number | null) {
  const path = join(dir, "video.mp4");
  const bytes = await readFile(path);
  if (sha256(bytes) !== videoHash) throw new Error("本地视频 SHA-256 不符，请恢复原文件");
  let frames: number[] | undefined;
  try {
    const meta = metadata(bytes);
    frames = await contactSheet(dir, path, Math.min(meta.durationSeconds, meta.trackSeconds));
    checkMetadata(meta);
    const ffprobe = await probe(path, meta);
    const frameSeconds = ((revealAtMs ?? 2000) + 250) / 1000;
    const cover = await sharp(await frame(path, frameSeconds)).resize({ height: 960 }).webp().toBuffer();
    await atomicWrite(join(dir, "cover.webp"), cover);
    return { passed: true as const, ...meta, ffprobe, frames, frameSeconds, coverSha256: sha256(cover) };
  } catch (error) {
    if (!(error instanceof Error) || "syscall" in error) throw error;
    return { passed: false as const, frames, reason: error.message };
  }
}

export type Quality = Awaited<ReturnType<typeof inspectAndCover>>;
