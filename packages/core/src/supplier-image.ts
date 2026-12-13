import type { SupplierUpload } from "@picagent/shared/product-schemas";
import { processImage, type ProcessedImage } from "./image.js";
import { fail } from "./api-errors.js";
import type { AppResponse } from "./api-response.js";

export interface PreparedNewUpload {
  kind: "new";
  filename: string;
  rawBytes: Buffer;
  processed: Omit<ProcessedImage, "generationInput">;
}

export async function decodeNewImageUpload(
  payload: SupplierUpload,
): Promise<{ ok: true; value: PreparedNewUpload } | { ok: false; response: AppResponse }> {
  const rawBytes = Buffer.from(payload.base64, "base64");
  try {
    const { generationInput: _unused, ...processed } = await processImage(rawBytes, payload.mimeType);
    return {
      ok: true,
      value: {
        kind: "new",
        filename: payload.filename,
        rawBytes,
        processed,
      },
    };
  } catch (error) {
    const code = error instanceof Error ? error.message : "INVALID_IMAGE";
    return { ok: false, response: fail(code, 400) };
  }
}
