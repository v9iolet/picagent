import { Client } from "minio";
import type { StorageAdapter, StorageObject } from "../types.js";

export class MinioStorage implements StorageAdapter {
  constructor(private readonly client: Client, private readonly bucket: string, private readonly expirySeconds = 300, private readonly fallbackBucket?: string) {}
  async put(object: StorageObject) { await this.client.putObject(this.bucket, object.key, object.bytes, object.bytes.length, { "Content-Type": object.contentType }); }
  private async locate(key: string) {
    try { return { bucket: this.bucket, metadata: await this.client.statObject(this.bucket, key) }; }
    catch (error) {
      if (!this.fallbackBucket) throw normalizeObjectError(error);
      try { return { bucket: this.fallbackBucket, metadata: await this.client.statObject(this.fallbackBucket, key) }; }
      catch (fallbackError) { throw normalizeObjectError(fallbackError); }
    }
  }
  private async resolveBucket(key: string) { return (await this.locate(key)).bucket; }
  async get(key: string) {
    const { bucket, metadata } = await this.locate(key);
    const chunkSize = 64 * 1024;
    const chunks: Buffer[] = [];
    for (let offset = 0; offset < metadata.size; offset += chunkSize) {
      const expected = Math.min(chunkSize, metadata.size - offset);
      const stream = await this.client.getPartialObject(bucket, key, offset, expected);
      const chunk = await new Promise<Buffer>((resolve, reject) => {
        const parts: Buffer[] = [];
        let received = 0;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          resolve(Buffer.concat(parts, received));
        };
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          stream.destroy();
          reject(new Error("OBJECT_READ_TIMEOUT"));
        }, 60_000);
        stream.on("data", (part) => {
          const buffer = Buffer.from(part);
          parts.push(buffer);
          received += buffer.length;
          if (received >= expected) {
            stream.destroy();
            finish();
          }
        });
        stream.once("end", finish);
        stream.once("error", (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          reject(error);
        });
      });
      if (chunk.length !== expected) throw new Error("OBJECT_READ_INCOMPLETE");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, metadata.size);
    return { key, bytes, contentType: metadata.metaData?.["content-type"] ?? "application/octet-stream" };
  }
  async stat(key: string) {
    try {
      const { metadata } = await this.locate(key);
      return { size: metadata.size, contentType: metadata.metaData?.["content-type"] ?? "application/octet-stream" };
    } catch (error) {
      if (error instanceof Error && error.message === "OBJECT_NOT_FOUND") return null;
      throw error;
    }
  }
  async getRange(key: string, start: number, end: number) {
    const bucket = this.fallbackBucket ? (await this.locate(key)).bucket : this.bucket;
    try { return await this.client.getPartialObject(bucket, key, start, end - start + 1); }
    catch (error) { throw normalizeObjectError(error); }
  }
  async previewUrl(key: string) { return this.client.presignedGetObject(await this.resolveBucket(key), key, this.expirySeconds); }
  async delete(key: string) { await this.client.removeObject(this.bucket, key); }
}

function normalizeObjectError(error: unknown): Error {
  const statusCode = typeof error === "object" && error !== null && "statusCode" in error ? (error as { statusCode?: number }).statusCode : undefined;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";
  return statusCode === 404 || /NoSuch|NotFound/i.test(code) ? new Error("OBJECT_NOT_FOUND") : new Error("OBJECT_READ_FAILED");
}
