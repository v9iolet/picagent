import { workspaceOwnerId } from "../auth/request-actor.js";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import ipaddr from "ipaddr.js";
import type { StorageAdapter } from "../types.js";

export class HookInputError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
function invalidVideo(): never {
  throw new HookInputError("HOOK_VIDEO_INVALID", "请选择包含视频轨的 MP4 或 MOV 文件");
}

// A box can extend to the end of its parent or carry an extended 64-bit length.
function* boxes(bytes: Buffer) {
  for (let start = 0; start < bytes.length; ) {
    if (bytes.length - start < 8) invalidVideo();
    const type = bytes.toString("latin1", start + 4, start + 8);
    let size = bytes.readUInt32BE(start);
    let header = 8;
    if (size === 1) {
      header = 16;
      if (bytes.length - start < header) invalidVideo();
      size = Number(bytes.readBigUInt64BE(start + 8));
    } else if (!size) size = bytes.length - start;
    if (size < header || size > bytes.length - start) invalidVideo();
    yield { type, data: bytes.subarray(start + header, start + size) };
    start += size;
  }
}
function child(bytes: Buffer, type: string) {
  for (const box of boxes(bytes)) if (box.type === type) return box.data;
  return null;
}
export function validDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 2 || value > 15)
    throw new HookInputError("HOOK_VIDEO_DURATION_INVALID", "钩子视频时长须为 2 至 15 秒");
  return value;
}
export function validateVideoSize(size: number) {
  if (size > 50 * 1024 ** 2) throw new HookInputError("HOOK_VIDEO_TOO_LARGE", "视频不能超过 50 MiB");
}
function supportsVideoBrand(ftyp: Buffer) {
  const major = ftyp.toString("latin1", 0, 4);
  if (/^M4[ABP] $/.test(major)) return false;
  const supported = /^(?:qt  |isom|iso[2-9]|mp4[12]|avc1|hvc1|hev1|dash|M4V |MSNV)$/;
  if (supported.test(major)) return true;
  // Bytes 4..7 hold the minor version. Compatible brands follow in four-byte groups.
  for (let i = 8; i < ftyp.length; i += 4) {
    if (supported.test(ftyp.toString("latin1", i, i + 4))) return true;
  }
  return false;
}

// mvhd and mdhd encode the time scale and tick count at the same offsets.
function headerDuration(header: Buffer | null) {
  if (!header || header[0] > 1 || header.length < (header[0] ? 32 : 20)) invalidVideo();
  const scale = header.readUInt32BE(header[0] ? 20 : 12);
  if (scale === 0) invalidVideo();
  const ticks = header[0] ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16);
  return ticks / scale;
}

// Extra checks for offline production only. Personal uploads may still be MOV or use other codecs.
export function readHookSeedTrack(bytes: Buffer) {
  const brand = child(bytes, "ftyp")?.toString("latin1", 0, 4);
  const moov = child(bytes, "moov");
  if (!moov || !brand || brand === "qt  ") throw new Error("内置钩子需要 MP4 容器");
  let duration: number | undefined;
  for (const track of boxes(moov)) {
    if (track.type !== "trak") continue;
    const mdia = child(track.data, "mdia");
    if (!mdia || child(mdia, "hdlr")?.toString("latin1", 8, 12) !== "vide") continue;
    if (duration !== undefined) throw new Error("内置钩子只能有一条视频轨");
    const minf = child(mdia, "minf");
    const stbl = minf && child(minf, "stbl");
    const stsd = stbl && child(stbl, "stsd");
    if (!stsd || !["avc1", "avc3"].includes(stsd.toString("latin1", 12, 16))) {
      throw new Error("内置钩子需要 H.264 视频轨");
    }
    duration = headerDuration(child(mdia, "mdhd"));
  }
  if (duration === undefined) invalidVideo();
  return duration;
}

export function parseHookVideo(bytes: Buffer) {
  validateVideoSize(bytes.length);
  const first = boxes(bytes).next().value;
  if (!first || first.type !== "ftyp" || first.data.length < 8 || first.data.length % 4) invalidVideo();
  if (!supportsVideoBrand(first.data)) invalidVideo();
  const moov = child(bytes, "moov");
  if (!moov) invalidVideo();
  const durationSeconds = validDuration(headerDuration(child(moov, "mvhd")));
  let best: { width: number; height: number } | undefined;
  for (const track of boxes(moov)) {
    if (track.type !== "trak") continue;
    const tkhd = child(track.data, "tkhd");
    if (!tkhd || tkhd[0] > 1) continue;
    const offset = tkhd[0] ? 88 : 76;
    if (tkhd.length < offset + 8) continue;
    let width = Math.round(tkhd.readUInt32BE(offset) / 65536);
    let height = Math.round(tkhd.readUInt32BE(offset + 4) / 65536);
    const mdia = child(track.data, "mdia");
    const handler = mdia && child(mdia, "hdlr");
    const video = handler?.toString("latin1", 8, 12) === "vide";
    if (!video || !width || !height) continue;
    // The 3×3 display matrix immediately precedes width and height. Quarter-turns
    // have zero diagonal entries and opposite signs on the two off-diagonal axes.
    const matrix = offset - 36;
    const a = tkhd.readInt32BE(matrix);
    const b = tkhd.readInt32BE(matrix + 4);
    const c = tkhd.readInt32BE(matrix + 12);
    const d = tkhd.readInt32BE(matrix + 16);
    if (a === 0 && d === 0 && b * c < 0) [width, height] = [height, width];
    if (!best || width * height > best.width * best.height) best = { width, height };
  }
  if (!best) invalidVideo();
  return { durationSeconds, width: best.width, height: best.height };
}

export function publicHookUrl(raw: unknown) {
  if (typeof raw === "string" && /^https:\/\/[^/@?#\\\s]+(?:[/?#]|$)/i.test(raw) && !/[\\\s]/.test(raw)) {
    try {
      const url = new URL(raw);
      const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
      const ip = ipaddr.isValid(host) ? ipaddr.process(host) : null;
      const validHost = ip
        ? ip.range() === "unicast" && (ip.kind() === "ipv4" || ip.match(ipaddr.IPv6.parseCIDR("2000::/3")))
        : host.includes(".") &&
          !/\.(?:localhost|local|internal|lan|home|localdomain|arpa)$/i.test(host) &&
          host.length <= 253 &&
          host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
      if (validHost && !url.username && !url.password && url.port !== "0") return url.href;
    } catch {
      /* Report invalid URLs with the same field error. */
    }
  }
  throw new HookInputError("HOOK_URL_INVALID", "请填写不含凭据的公网 HTTPS 链接");
}

export async function uploadHookFiles(storage: StorageAdapter, video: { filename: string; bytes: Buffer }, cover?: Buffer) {
  if (!/\.(?:mov|mp4)$/i.test(video.filename)) invalidVideo();
  const { bytes } = video;
  validateVideoSize(bytes.length);
  const metadata = parseHookVideo(bytes);
  let coverBytes: Buffer | null = null;
  if (cover) {
    if (cover.length > 10 * 1024 ** 2)
      throw new HookInputError("HOOK_COVER_INVALID", "封面须为 10 MiB 以内的图片");
    try {
      const input = sharp(cover, { limitInputPixels: 40_000_000 });
      if (!["png", "jpeg", "webp"].includes((await input.metadata()).format ?? "")) throw new Error();
      coverBytes = await input
        .rotate()
        .resize({ width: 960, height: 960, fit: "inside", withoutEnlargement: true })
        .webp()
        .toBuffer();
    } catch {
      throw new HookInputError("HOOK_COVER_INVALID", "请选择 PNG、JPEG 或 WebP 封面");
    }
  }
  const owner = workspaceOwnerId();
  const prefix = owner ? `viral-hooks/${owner}/${randomUUID()}` : `viral-hooks/${randomUUID()}`;
  const mov = boxes(bytes).next().value!.data.toString("latin1", 0, 4) === "qt  ";
  const videoObjectKey = prefix + (mov ? "/video.mov" : "/video.mp4");
  const coverObjectKey = coverBytes ? prefix + "/cover.webp" : null;
  await storage.put({ key: videoObjectKey, contentType: mov ? "video/quicktime" : "video/mp4", bytes });
  if (coverObjectKey && coverBytes) {
    try {
      await storage.put({ key: coverObjectKey, contentType: "image/webp", bytes: coverBytes });
    } catch (error) {
      await storage.delete(videoObjectKey);
      throw error;
    }
  }
  return { videoObjectKey, coverObjectKey, ...metadata };
}
