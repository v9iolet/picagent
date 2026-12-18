import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, readFile, rename, rm, writeFile } from "node:fs/promises";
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

export async function atomicWrite(path: string, data: Buffer | string, mode = 0o600) {
  const tmp = path + "." + process.pid + ".tmp";
  await writeFile(tmp, data, { mode: 0o600, flush: true });
  // Apply the final permissions before rename, even with a restrictive umask.
  await chmod(tmp, mode);
  await rename(tmp, path);
}

export async function requireFfmpeg() {
  for (const [name, path] of [["ffmpeg", ffmpeg()], ["ffprobe", ffprobe()]]) {
    const version = await run(path, ["-version"], { timeout: 10_000 }).catch(() => null);
    if (!version?.stdout.startsWith(name + " version")) {
      throw new Error(`无法运行 ${name}，请检查 ${name.toUpperCase()}_PATH 或 PATH`);
    }
  }
}

export async function prepareVideo(dir: string, original: { mediaId: string; sha256: string }, stripAudio: boolean) {
  const source = join(dir, `original-${original.mediaId}.mp4`);
  const target = join(dir, "video.mp4");
  const bytes = await readFile(source);
  if (sha256(bytes) !== original.sha256) throw new Error("原始下载 SHA-256 不符，请恢复原文件");
  const { streams } = await probe(source);
  const video = streams.find((s: Stream) => s.codec_type === "video");
  if (!video) throw new Error("原片缺少视频轨");
  const videoTranscoded = video.codec_name !== "h264" || video.pix_fmt !== "yuv420p";
  if (!videoTranscoded && !stripAudio) {
    await atomicWrite(target, bytes);
    return { videoSha256: original.sha256, videoTranscoded };
  }
  const tmp = join(dir, "video.tmp.mp4");
  try {
    await run(ffmpeg(), [
      "-nostdin", "-v", "error", "-y", "-i", source, "-map", "0:v:0",
      ...(stripAudio ? ["-an"] : ["-map", "0:a:0?", "-c:a", "copy"]),
      ...(videoTranscoded ? ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "medium"] : ["-c:v", "copy"]),
      "-movflags", "+faststart", tmp,
    ], { timeout: 180_000 }).catch(() => { throw new Error("ffmpeg 转码或去音轨失败，已保留原片，可重跑继续处理"); });
    await rename(tmp, target);
    return { videoSha256: sha256(await readFile(target)), videoTranscoded };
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
  // H3 aligns its 768P portrait output to one of these integer frame sizes.
  const h3Portrait = width === 768 && [1344, 1360, 1366, 1376].includes(height);
  if (width < 720 || height < 1280 || (!h3Portrait && width * 16 !== height * 9)) {
    throw new Error(`画面 ${width}×${height} 不满足 9:16 或允许的 768P 竖版尺寸，最低为 720×1280`);
  }
  return meta;
}

export function inspectVideo(bytes: Buffer) {
  return checkMetadata(metadata(bytes));
}

interface Stream {
  codec_type: string;
  codec_name: string;
  pix_fmt?: string;
  duration: string;
  width: number;
  height: number;
  sample_aspect_ratio?: string;
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
}

interface Probe {
  format: { duration: string };
  streams: Stream[];
}

async function probe(path: string): Promise<Probe> {
  const output = await run(ffprobe(), [
    "-v", "error", "-show_format", "-show_streams", "-of", "json", path,
  ], { timeout: 30_000 }).catch(error => {
    // Let spawn failures escape inspectAndCover so a retry can reuse the download.
    if (error.syscall) throw error;
    throw new Error("ffprobe 无法读取视频");
  });
  return JSON.parse(output.stdout);
}

export function inspectProbe({ format, streams }: Probe, meta: { width: number; height: number }, requireAudio: boolean) {
  const video = streams.find(s => s.codec_type === "video");
  if (video?.codec_name !== "h264" || video.pix_fmt !== "yuv420p") throw new Error("ffprobe 未检测到 8-bit H.264 视频轨");
  const quarterTurn = (angle: unknown) => Math.abs(Number(angle)) % 180 === 90;
  const rotated = quarterTurn(video.tags?.rotate) ||
    video.side_data_list?.some((s: { rotation?: number }) => quarterTurn(s.rotation));
  const [w, h] = rotated ? [video.height, video.width] : [video.width, video.height];
  if (w !== meta.width || h !== meta.height || (video.sample_aspect_ratio && video.sample_aspect_ratio !== "1:1")) {
    throw new Error("ffprobe 视频轨尺寸或像素比例与容器不符");
  }
  const durationSeconds = Number(format.duration), trackSeconds = Number(video.duration);
  checkDuration("ffprobe 容器", durationSeconds);
  checkDuration("ffprobe 视频轨", trackSeconds);
  const audio = streams.find(s => s.codec_type === "audio");
  if (requireAudio) {
    if (audio?.codec_name !== "aac") throw new Error("缺少 AAC 音轨");
    if (!(Math.abs(Number(audio.duration) - trackSeconds) <= 0.25)) throw new Error("音视频轨时长差超过 0.25s");
  }
  return { durationSeconds, trackSeconds, audioSeconds: audio ? Number(audio.duration) : undefined };
}

async function detectVolume(path: string) {
  const { stderr } = await run(ffmpeg(), [
    "-nostdin", "-i", path, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-",
  ], { timeout: 30_000 }).catch(error => {
    if (error.syscall) throw error;
    throw new Error("无法分析音量");
  });
  const mean = Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)?.[1]);
  const max = Number(stderr.match(/max_volume:\s*(-?[\d.]+) dB/)?.[1]);
  if (!Number.isFinite(mean) || !Number.isFinite(max)) throw new Error("无法解析音量");
  return { mean, max };
}

async function frame(path: string, time: number) {
  const { stdout } = await run(ffmpeg(), [
    "-nostdin", "-v", "error", "-ss", String(time), "-i", path, "-frames:v", "1",
    "-vf", "scale=-2:1280", "-f", "image2pipe", "-vcodec", "png", "pipe:1",
  ], { encoding: "buffer", maxBuffer: 12 * 1024 ** 2, timeout: 30_000 }).catch(error => {
    if (error.syscall) throw error;
    throw new Error(`ffmpeg 抽帧失败（${time}s）`);
  });
  if (!stdout.length) throw new Error(`未取到 ${time}s 画面`);
  return stdout;
}

async function contactSheet(dir: string, path: string, duration: number) {
  // Keep the diagnostic sheet for short clips without seeking beyond their last frame.
  const lastSafeTime = Math.max(0.05, duration - 0.05);
  const times = duration < 4
    ? [1, 3, 5, 7, 9].map(step => Number((lastSafeTime * step / 10).toFixed(6)))
    : [0.2, 1.3, 2.5, 3.7, Number((duration - 0.2).toFixed(6))];
  const images = [];
  for (const [i, time] of times.entries()) {
    // Keep the entire frame, including corners and edges where watermarks can appear.
    const input = await sharp(await frame(path, time)).resize(720, 1280, { fit: "contain" }).webp({ lossless: true }).toBuffer();
    await atomicWrite(join(dir, `frame-${i + 1}.webp`), input);
    images.push({ input, left: i * 720, top: 0 });
  }
  const sheet = await sharp({ create: { width: 3600, height: 1280, channels: 3, background: "black" } })
    .composite(images).webp({ lossless: true }).toBuffer();
  await atomicWrite(join(dir, "contact-sheet.webp"), sheet);
  return times;
}

export async function inspectAndCover(dir: string, videoHash: string, revealAtMs: number | null, requireAudio = true) {
  const path = join(dir, "video.mp4");
  const bytes = await readFile(path);
  if (sha256(bytes) !== videoHash) throw new Error("本地视频 SHA-256 不符，请恢复原文件");
  let frames: number[] | undefined;
  let volume: Awaited<ReturnType<typeof detectVolume>> | undefined;
  try {
    const meta = metadata(bytes);
    frames = await contactSheet(dir, path, Math.min(meta.durationSeconds, meta.trackSeconds));
    checkMetadata(meta);
    const ffprobe = inspectProbe(await probe(path), meta, requireAudio);
    if (requireAudio) {
      volume = await detectVolume(path);
      if (volume.max < -42) throw new Error(`峰值音量 ${volume.max} dB 低于 -42 dB`);
    }
    const frameSeconds = ((revealAtMs ?? 2000) + 250) / 1000;
    const cover = await sharp(await frame(path, frameSeconds)).resize({ height: 960 }).webp().toBuffer();
    await atomicWrite(join(dir, "cover.webp"), cover);
    return { passed: true as const, ...meta, ffprobe, volume, frames, frameSeconds, coverSha256: sha256(cover) };
  } catch (error) {
    if (!(error instanceof Error) || "syscall" in error) throw error;
    return { passed: false as const, frames, volume, reason: error.message };
  }
}

export type Quality = Awaited<ReturnType<typeof inspectAndCover>>;
