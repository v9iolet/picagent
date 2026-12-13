import { fail } from "@picagent/core/api-errors";
import { ok, type AppResponse } from "@picagent/core/api-response";
import type { StorageAdapter } from "@picagent/core/types";

function parseRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

export async function storageRangeResponse(storage: StorageAdapter, key: string, range?: string): Promise<AppResponse> {
  if (!storage.stat || !storage.getRange) return fail("OBJECT_READ_FAILED", 503);
  try {
    const object = await storage.stat(key);
    if (!object) return fail("OBJECT_NOT_FOUND", 404);
    const { size, contentType } = object;
    const headers: Record<string, string> = { "accept-ranges": "bytes", "content-type": contentType, "cache-control": "private, max-age=60" };
    const part = range === undefined ? { start: 0, end: size - 1 } : parseRange(range, size);
    if (!part) {
      return { ...ok(null, 416), headers: { ...headers, "content-range": `bytes */${size}`, "content-length": "0" }, raw: Buffer.alloc(0) };
    }
    const { start, end } = part;
    headers["content-length"] = String(end - start + 1);
    if (range !== undefined) headers["content-range"] = `bytes ${start}-${end}/${size}`;
    const response = { ...ok(null, range === undefined ? 200 : 206), headers };
    return size ? { ...response, stream: await storage.getRange(key, start, end) } : { ...response, raw: Buffer.alloc(0) };
  } catch (error) {
    return error instanceof Error && error.message === "OBJECT_NOT_FOUND" ? fail("OBJECT_NOT_FOUND", 404) : fail("OBJECT_READ_FAILED", 502);
  }
}
