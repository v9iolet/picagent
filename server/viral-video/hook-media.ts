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
export function parseHookVideo(bytes: Buffer) {
  validateVideoSize(bytes.length);
  const first = boxes(bytes).next().value;
  if (!first || first.type !== "ftyp" || first.data.length < 8 || first.data.length % 4) invalidVideo();
  const brand = first.data.toString("latin1", 0, 4);
  if (!/^(?:qt  |isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV)$/.test(brand)) invalidVideo();
  const moov = child(bytes, "moov");
  if (!moov) invalidVideo();
  const mvhd = child(moov, "mvhd");
  if (!mvhd || mvhd[0] > 1 || mvhd.length < (mvhd[0] ? 32 : 20)) invalidVideo();
  const scale = mvhd.readUInt32BE(mvhd[0] ? 20 : 12);
  const ticks = mvhd[0] ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16);
  const durationSeconds = validDuration(ticks / scale);
  let best: { width: number; height: number; video: boolean } | undefined;
  for (const track of boxes(moov)) {
    if (track.type !== "trak") continue;
    const tkhd = child(track.data, "tkhd");
    if (!tkhd || tkhd[0] > 1) continue;
    const offset = tkhd[0] ? 88 : 76;
    if (tkhd.length < offset + 8) continue;
    const width = Math.round(tkhd.readUInt32BE(offset) / 65536);
    const height = Math.round(tkhd.readUInt32BE(offset + 4) / 65536);
    const mdia = child(track.data, "mdia");
    const handler = mdia && child(mdia, "hdlr");
    const video = handler?.toString("latin1", 8, 12) === "vide";
    if (handler && !video) continue;
    if (
      width &&
      height &&
      (!best || (video && !best.video) || (video === best.video && width * height > best.width * best.height))
    )
      best = { width, height, video };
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

export async function uploadHookMedia(storage: StorageAdapter, form: FormData) {
  const video = form.get("video");
  const cover = form.get("cover");
  if (!(video instanceof File) || !/\.(?:mov|mp4)$/i.test(video.name)) invalidVideo();
  validateVideoSize(video.size);
  const bytes = Buffer.from(await video.arrayBuffer());
  const metadata = parseHookVideo(bytes);
  let coverBytes: Buffer | null = null;
  if (cover !== null) {
    if (!(cover instanceof File) || cover.size > 10 * 1024 ** 2)
      throw new HookInputError("HOOK_COVER_INVALID", "封面须为 10 MiB 以内的图片");
    try {
      const input = sharp(Buffer.from(await cover.arrayBuffer()), { limitInputPixels: 40_000_000 });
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
  const prefix = "viral-hooks/" + randomUUID();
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
