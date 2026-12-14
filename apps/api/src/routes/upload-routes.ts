import multipart from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { fail } from "@picagent/core/api-errors";
import { IMAGE_MAX_BYTES } from "@picagent/core/image";
import { ok, type AppResponse } from "@picagent/core/api-response";
import type { StudioServices } from "@picagent/core/services/studio-services";
import type { UploadFile } from "@picagent/core/types";
import { HookInputError, uploadHookFiles } from "@picagent/core/viral-video/hook-media";
import { SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES, VIRAL_HOOK_UPLOAD_BODY_MAX_BYTES } from "../request-body-limit.js";
import { respond, sendResult } from "../http/creation.js";

const MiB = 1024 ** 2;
const invalid = () => fail("INVALID_MULTIPART", 400, "上传表单格式无效或缺少文件");
const oversized = () => fail("PAYLOAD_TOO_LARGE", 413);
type Form = { files: Map<string, UploadFile>; ordinal?: number };

async function readParts(request: FastifyRequest, hook: boolean): Promise<Form | AppResponse> {
  const files = new Map<string, UploadFile>();
  let ordinal: number | undefined;
  const limits = { fileSize: hook ? 50 * MiB : IMAGE_MAX_BYTES, files: hook ? 2 : 1, fields: 32, fieldSize: MiB };
  for await (const part of request.parts({ limits })) {
    if (part.type === "field") {
      if (hook && part.fieldname === "cover") return fail("HOOK_COVER_INVALID", 400, "封面须为 10 MiB 以内的图片");
      if (part.valueTruncated) return oversized();
      if (part.fieldname === "ordinal" && ordinal === undefined) ordinal = Number(part.value);
      continue;
    }
    const name = hook ? part.fieldname : "image";
    if (!part.filename || files.has(name) || (hook && name !== "cover" && name !== "video")) {
      part.file.resume();
      return invalid();
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const limit = name === "cover" ? 10 * MiB : limits.fileSize;
    for await (const chunk of part.file) {
      size += chunk.length;
      if (size > limit || part.file.truncated) return oversized();
      chunks.push(chunk);
    }
    if (part.file.truncated) return oversized();
    // Busboy decodes both raw UTF-8 header bytes and RFC 5987 extended parameters.
    files.set(name, { filename: part.filename, mimeType: part.mimetype, bytes: Buffer.concat(chunks, size) });
  }
  return { files, ordinal };
}

// Multipart bypasses Fastify's JSON/buffer reader. Count the complete wire body,
// including boundaries, fields and preamble even without a Content-Length.
async function readForm(request: FastifyRequest, hook = false): Promise<Form | AppResponse> {
  if (!request.isMultipart()) return invalid();
  const { raw } = request;
  let total = 0;
  let overflow!: () => void;
  const exceeded = new Promise<AppResponse>(resolve => { overflow = () => resolve(oversized()); });
  function count(chunk: Buffer) {
    total += chunk.length;
    if (total > request.routeOptions.bodyLimit) {
      raw.unpipe();
      raw.resume();
      overflow();
    }
  }
  raw.on("data", count);
  try {
    return await Promise.race([readParts(request, hook), exceeded]);
  } catch (error) {
    return (error as { statusCode?: number }).statusCode === 413 ? oversized() : invalid();
  } finally {
    raw.off("data", count);
  }
}

export async function registerUploads(app: FastifyInstance, services: StudioServices,
  upload: (suiteId: string, file: UploadFile) => Promise<AppResponse>) {
  await app.register(multipart);
  app.addHook("onRequest", async (request, reply) => {
    if (Number(request.headers["content-length"]) > request.routeOptions.bodyLimit) {
      return sendResult(reply, oversized());
    }
    if (!/^multipart\/form-data(?:;|$)/i.test(request.headers["content-type"] ?? "")) {
      return sendResult(reply, invalid());
    }
  });
  const schema = { consumes: ["multipart/form-data"] };
  const image = { bodyLimit: SINGLE_IMAGE_UPLOAD_BODY_MAX_BYTES, schema };
  function singleImage(store: (file: UploadFile, request: FastifyRequest) => Promise<AppResponse>) {
    return respond(async ({ request, idempotencyKey }) => {
      const form = await readForm(request);
      if ("status" in form) return form;
      const file = form.files.get("image");
      return file ? store({ ...file, ordinal: form.ordinal, idempotencyKey }, request) : invalid();
    });
  }
  app.post("/api/suites/:suiteId/input-images", image, singleImage((file, request) =>
    upload((request.params as { suiteId: string }).suiteId, file)));
  app.post("/api/listing-copies/:jobId/input-images", image, singleImage((file, request) =>
    services.listing.request("POST", request.url, file)));
  app.post("/api/image-editor/sessions/:sessionId/versions/:versionId/restore-inputs", image, singleImage(async (file, request) =>
    services.deps.imageEditorApi?.request("POST", request.url.split("?")[0], {
      headers: { "content-type": request.headers["content-type"] }, body: file,
    }) ?? fail("IMAGE_EDITOR_NOT_CONFIGURED", 503)));
  app.post("/api/viral-video/hooks/upload", { bodyLimit: VIRAL_HOOK_UPLOAD_BODY_MAX_BYTES, schema },
    respond(async ({ request }) => {
      const form = await readForm(request, true);
      if ("status" in form) return form;
      const video = form.files.get("video");
      if (!video) return invalid();
      try {
        return ok(await uploadHookFiles(services.deps.storage, video, form.files.get("cover")?.bytes), 201);
      } catch (error) {
        if (error instanceof HookInputError) return fail(error.code, 400, error.message);
        throw error;
      }
    }));
}
