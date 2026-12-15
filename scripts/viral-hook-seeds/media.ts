import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { parseHookVideo, readHookSeedTrack } from "@picagent/core/viral-video/hook-media";

const run = promisify(execFile);
export function sha256(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function atomicWrite(path: string, data: Buffer | string) {
  const tmp = path + "." + process.pid + ".tmp";
  await writeFile(tmp, data, { mode: 0o600, flush: true });
  await rename(tmp, path);
}

export async function requireFfmpeg() {
  try { await run("ffmpeg", ["-version"]); }
  catch { throw new Error("抽取封面需要 ffmpeg，请安装并加入 PATH 后再执行"); }
}

function checkDuration(label: string, seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 4 || seconds > 6) {
    throw new Error(`${label}时长 ${seconds}s 不在 4.000–6.000s 内`);
  }
}

export function inspectVideo(bytes: Buffer) {
  const meta = parseHookVideo(bytes);
  checkDuration("容器", meta.durationSeconds);
  const trackSeconds = readHookSeedTrack(bytes);
  checkDuration("视频轨", trackSeconds);
  const { width, height } = meta;
  if (width < 720 || height < 1280 || width * 16 !== height * 9) {
    throw new Error(`画面 ${width}×${height} 不满足 9:16 且至少 720×1280`);
  }
  return { ...meta, trackSeconds, size: bytes.length };
}

async function probe(path: string, meta: ReturnType<typeof inspectVideo>) {
  const output = await run("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_format", "-show_streams", "-of", "json", path,
  ], { timeout: 30_000 }).catch(error => {
    if (error.code === "ENOENT") return null;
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

export async function inspectAndCover(dir: string, videoHash: string, revealAtMs: number | null) {
  const path = join(dir, "video.mp4");
  const bytes = await readFile(path);
  if (sha256(bytes) !== videoHash) throw new Error("本地视频 SHA-256 不符，请恢复原文件");
  try {
    const meta = inspectVideo(bytes);
    const ffprobe = await probe(path, meta);
    const frameSeconds = ((revealAtMs ?? 2000) + 250) / 1000;
    const { stdout } = await run("ffmpeg", [
      "-nostdin", "-v", "error", "-ss", String(frameSeconds), "-i", path, "-frames:v", "1",
      "-vf", "scale=-2:960", "-f", "image2pipe", "-vcodec", "png", "pipe:1",
    ], { encoding: "buffer", maxBuffer: 8 * 1024 ** 2, timeout: 30_000 }).catch(() => {
      throw new Error("ffmpeg 抽帧失败");
    });
    const cover = await sharp(stdout).webp().toBuffer();
    await atomicWrite(join(dir, "cover.webp"), cover);
    return { passed: true as const, ...meta, ffprobe, frameSeconds, coverSha256: sha256(cover) };
  } catch (error) {
    if (!(error instanceof Error) || "syscall" in error) throw error;
    return { passed: false as const, reason: error.message };
  }
}

export type Quality = Awaited<ReturnType<typeof inspectAndCover>>;
