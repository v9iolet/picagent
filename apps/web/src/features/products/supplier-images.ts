import * as z from "zod";
import { PRODUCT_CARD_ALLOWED_IMAGE_MIMES, PRODUCT_CARD_MAX_IMAGE_BYTES, PRODUCT_CARD_MAX_SUPPLIER_IMAGES, type ProductCard, type ProductCardFields } from "@picagent/shared/product-card";
import { productCardUpdateSchema } from "@picagent/shared/product-schemas";
import type { ApiProductCardNewImagePayload, ApiProductCardUpdateImagePayload } from "../../api/client";
import { imageMimeType } from "../../hooks/useImageUpload";

const fileSchema = z.object({
  type: z.enum(PRODUCT_CARD_ALLOWED_IMAGE_MIMES, "格式不支持，仅支持 JPG / PNG / WebP"),
  size: z.number().positive("图片内容为空").max(PRODUCT_CARD_MAX_IMAGE_BYTES, "超过 12 MiB 大小限制"),
});

export type ProductCardSupplierImageDraft =
  | {
      kind: "existing";
      localId: string;
      imageId: string;
      filename: string;
      mimeType: string;
      previewUrl: string;
      originalPreviewUrl?: string;
      sha256?: string;
    }
  | {
      kind: "new";
      localId: string;
      filename: string;
      mimeType: string;
      previewUrl: string;
      bytesBase64: string;
      sha256?: string;
    };

export function productCardFieldsFromCard(card: ProductCard): ProductCardFields {
  return {
    name: card.name,
    sellingPoints: [...card.sellingPoints],
    specifications: card.specifications,
    materialsCraft: card.materialsCraft,
    audienceScenarios: card.audienceScenarios,
    packageContents: card.packageContents,
    painPointsComparison: card.painPointsComparison,
    usageDemoHighlights: card.usageDemoHighlights,
    certificationsProhibitions: card.certificationsProhibitions,
  };
}

export function supplierImagesFromCard(card: ProductCard): ProductCardSupplierImageDraft[] {
  return card.supplierImages.map((img) => ({
    kind: "existing",
    localId: `existing:${img.id}`,
    imageId: img.id,
    filename: img.originalFilename,
    mimeType: img.mimeType,
    previewUrl: img.thumbnailPreviewUrl,
    originalPreviewUrl: img.originalPreviewUrl,
    sha256: img.sha256,
  }));
}

export function toCreateSupplierImagePayloads(
  images: ProductCardSupplierImageDraft[],
): ApiProductCardNewImagePayload[] {
  const result: ApiProductCardNewImagePayload[] = [];
  for (const image of images) {
    if (image.kind === "new") {
      result.push({
        filename: image.filename,
        mimeType: image.mimeType,
        bytesBase64: image.bytesBase64,
      });
    }
  }
  return result;
}

export function toUpdateSupplierImagePayloads(
  images: ProductCardSupplierImageDraft[],
): ApiProductCardUpdateImagePayload[] {
  return images.map((image) =>
    image.kind === "existing"
      ? { imageId: image.imageId }
      : {
          filename: image.filename,
          mimeType: image.mimeType,
          bytesBase64: image.bytesBase64,
        },
  );
}

let imageDraftSeq = 0;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function computeSha256Optional(buffer: ArrayBuffer): Promise<string | undefined> {
  if (typeof globalThis.crypto?.subtle?.digest !== "function") return undefined;
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

export async function readSupplierImageFiles(
  fileList: FileList | File[],
  existing: ProductCardSupplierImageDraft[],
): Promise<{ added: ProductCardSupplierImageDraft[]; errors: string[] }> {
  const files = Array.from(fileList);
  const errors: string[] = [];
  const added: ProductCardSupplierImageDraft[] = [];
  const seenHashes = new Set<string>(
    existing.map((item) => item.sha256).filter((item): item is string => Boolean(item)),
  );
  let remaining = Math.max(0, PRODUCT_CARD_MAX_SUPPLIER_IMAGES - existing.length);

  for (const file of files) {
    if (remaining <= 0) {
      errors.push(`供应商参考图最多上传 ${PRODUCT_CARD_MAX_SUPPLIER_IMAGES} 张`);
      break;
    }
    const parsed = fileSchema.safeParse({ type: imageMimeType(file), size: file.size });
    if (!parsed.success) {
      errors.push(`「${file.name}」${parsed.error.issues[0].message}`);
      continue;
    }
    const mimeType = parsed.data.type;
    try {
      const buffer = await file.arrayBuffer();
      const sha256 = await computeSha256Optional(buffer);
      if (sha256 && seenHashes.has(sha256)) {
        errors.push(`「${file.name}」与已有图片重复，已自动去重`);
        continue;
      }
      if (sha256) seenHashes.add(sha256);
      const bytesBase64 = arrayBufferToBase64(buffer);
      imageDraftSeq += 1;
      const image: ProductCardSupplierImageDraft = {
        kind: "new",
        localId: `new:${Date.now()}-${imageDraftSeq}`,
        filename: file.name || `supplier-${imageDraftSeq}.png`,
        mimeType,
        previewUrl: `data:${mimeType};base64,${bytesBase64}`,
        bytesBase64,
        sha256,
      };
      added.push(image);
      remaining -= 1;
    } catch {
      errors.push(`读取「${file.name}」失败，请重试`);
    }
  }

  // Validate the complete ordered patch, including IDs that already exist on the server.
  if (added.length && !productCardUpdateSchema.shape.supplierImages.safeParse(
    toUpdateSupplierImagePayloads([...existing, ...added]),
  ).success) {
    return { added: [], errors: [...errors, "供应商参考图数据无效，请重新选择"] };
  }
  return { added, errors };
}
