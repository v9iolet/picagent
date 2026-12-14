import { Readable } from "node:stream";
import { ok, type AppResponse } from "./api-response.js";

export interface ZipEntryInput {
  name: string;
  data: Buffer;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Creates a standards-compliant uncompressed (STORE) ZIP buffer with UTF-8 filenames. */
export function createZipBuffer(entries: ZipEntryInput[]): Buffer {
  return Buffer.concat([...zipChunks(entries)]);
}

// Write local records directly, retaining only the small central directory.
function* zipChunks(entries: ZipEntryInput[]) {
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name.replace(/^\/+/, ""), "utf8");
    const data = entry.data;
    const checksum = crc32(data);
    const size = data.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(0, 8); // compression method: STORE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x21, 12); // mod date (1980-01-01)
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    yield localHeader;
    yield nameBytes;
    yield data;

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central directory header signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(0, 10); // STORE
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x21, 14); // mod date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central dir
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  yield centralDirectory;
  yield eocd;
}

export function zipResponse(entries: ZipEntryInput[], headers: Record<string, string>, data: unknown = null): AppResponse {
  return {
    ...ok(data),
    headers: { "content-type": "application/zip", "cache-control": "private, max-age=60", ...headers },
    stream: Readable.from(zipChunks(entries)),
  };
}

/** Reads entries from a STORE ZIP buffer (useful for contract verification). */
export function readZipEntries(zip: Buffer): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  let cursor = 0;
  while (cursor + 30 <= zip.length && zip.readUInt32LE(cursor) === 0x04034b50) {
    const compression = zip.readUInt16LE(cursor + 8);
    if (compression !== 0) throw new Error(`UNSUPPORTED_ZIP_COMPRESSION:${compression}`);
    const expectedCrc = zip.readUInt32LE(cursor + 14);
    const size = zip.readUInt32LE(cursor + 18);
    const nameLen = zip.readUInt16LE(cursor + 26);
    const extraLen = zip.readUInt16LE(cursor + 28);
    const nameStart = cursor + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = zip.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const data = Buffer.from(zip.subarray(dataStart, dataStart + size));
    if (crc32(data) !== expectedCrc) throw new Error(`ZIP_CRC_MISMATCH:${name}`);
    result.set(name, data);
    cursor = dataStart + size;
  }
  return result;
}
