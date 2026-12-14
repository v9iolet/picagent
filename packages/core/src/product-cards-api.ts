import { workspaceOwnerId } from "./auth/request-actor.js";
import type { ProductOnboardingRepository } from "./product-onboarding/index.js";
import { randomUUID } from "node:crypto";
import {
  createProductCardSnapshot,
  productCardFieldsSchema,
  type ProductCard,
  type ProductCardSnapshot,
  type ProductCardStatus,
  type ProductCardSupplierImage,
} from "@picagent/shared/product-card";
import { normalizeUuid } from "./http/validators.js";
import { previewStorageObject } from "./http/binary-response.js";
import { fail } from "./api-errors.js";
import { now, ok, type AppResponse } from "./api-response.js";
import { decodeNewImageUpload, type PreparedNewUpload } from "./supplier-image.js";
import type { ProductCardCreate, ProductCardUpdate } from "@picagent/shared/product-schemas";
import type {
  ProductCardRepository,
  StorageAdapter,
  StoredProductCardImage,
} from "./types.js";

interface PreparedExistingImage {
  kind: "existing";
  image: ProductCardSupplierImage;
}

type PreparedImageEntry = PreparedNewUpload | PreparedExistingImage;

export async function resolvePublishedProductCardSnapshot(
  rawProductCardId: unknown,
  productCards: ProductCardRepository | undefined,
  snapshotAt = now(),
): Promise<
  | { ok: true; snapshot: ProductCardSnapshot | null }
  | { ok: false; response: AppResponse }
> {
  if (rawProductCardId === undefined || rawProductCardId === null) {
    return { ok: true, snapshot: null };
  }
  if (typeof rawProductCardId !== "string") {
    return { ok: false, response: fail("PRODUCT_CARD_NOT_AVAILABLE", 400) };
  }
  const trimmed = rawProductCardId.trim();
  if (!trimmed) {
    return { ok: true, snapshot: null };
  }
  const normalizedId = normalizeUuid(trimmed);
  if (!normalizedId) {
    return { ok: false, response: fail("PRODUCT_CARD_NOT_AVAILABLE", 400) };
  }
  const card = productCards ? await productCards.get(normalizedId) : null;
  if (!card) {
    return { ok: false, response: fail("PRODUCT_CARD_NOT_AVAILABLE", 404) };
  }
  if (card.status !== "published") {
    return { ok: false, response: fail("PRODUCT_CARD_NOT_AVAILABLE", 400) };
  }
  return {
    ok: true,
    snapshot: createProductCardSnapshot(card, snapshotAt),
  };
}

export function createProductCardsApi(deps: {
  sessions?: ProductOnboardingRepository;
  productCards: ProductCardRepository;
  storage: StorageAdapter;
}) {
  async function deleteCardStorageKeys(cardId: string, images: Array<{ originalObjectKey: string; thumbnailObjectKey: string }>) {
    const prefix = `product-cards/${cardId}/images/`;
    const keys = images
      .flatMap((image) => [image.originalObjectKey, image.thumbnailObjectKey])
      .filter((key) => key.startsWith(prefix));
    await Promise.all(keys.map((key) => deps.storage.delete(key).catch(() => undefined)));
  }

  async function persistPreparedImages(
    cardId: string,
    entries: PreparedImageEntry[],
    createdAt: string,
  ): Promise<{ finalImages: StoredProductCardImage[]; uploadedImages: StoredProductCardImage[] }> {
    const finalImages: StoredProductCardImage[] = [];
    const uploadedImages: StoredProductCardImage[] = [];

    try {
      for (const [index, entry] of entries.entries()) {
        const ordinal = index + 1;
        if (entry.kind === "existing") {
          finalImages.push({
            id: entry.image.id,
            productCardId: cardId,
            ordinal,
            originalObjectKey: entry.image.originalObjectKey,
            thumbnailObjectKey: entry.image.thumbnailObjectKey,
            sha256: entry.image.sha256,
            width: entry.image.width,
            height: entry.image.height,
            mimeType: entry.image.mimeType,
            originalFilename: entry.image.originalFilename,
            createdAt: entry.image.createdAt,
          });
          continue;
        }

        const imageId = randomUUID();
        const prefix = `product-cards/${cardId}/images/${imageId}`;
        const originalObjectKey = `${prefix}/original`;
        const thumbnailObjectKey = `${prefix}/thumbnail`;

        await deps.storage.put({
          key: originalObjectKey,
          bytes: entry.rawBytes,
          contentType: entry.processed.mimeType,
        });
        await deps.storage.put({
          key: thumbnailObjectKey,
          bytes: entry.processed.thumbnail,
          contentType: "image/jpeg",
        });

        const stored: StoredProductCardImage = {
          id: imageId,
          productCardId: cardId,
          ordinal,
          originalObjectKey,
          thumbnailObjectKey,
          sha256: entry.processed.sha256,
          width: entry.processed.width,
          height: entry.processed.height,
          mimeType: entry.processed.mimeType,
          originalFilename: entry.filename,
          createdAt,
        };
        uploadedImages.push(stored);
        finalImages.push(stored);
      }
      return { finalImages, uploadedImages };
    } catch (error) {
      await deleteCardStorageKeys(cardId, uploadedImages);
      throw error;
    }
  }

  async function handleList(query: Parameters<ProductCardRepository["list"]>[0]) {
    return ok(await deps.productCards.list(query));
  }

  async function handleGet(cardId: string) {
    const card = await deps.productCards.get(cardId);
    return card ? ok(card) : fail("PRODUCT_CARD_NOT_FOUND", 404);
  }

  async function handleCreate({ sourceSessionId, supplierImages, ...fields }: ProductCardCreate): Promise<AppResponse> {
    if (sourceSessionId && workspaceOwnerId() && !await deps.sessions?.get(sourceSessionId)) {
      return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
    }

    const dedupedEntries: PreparedNewUpload[] = [];
    const seenHashes = new Set<string>();
    for (const rawEntry of supplierImages) {
      const decoded = await decodeNewImageUpload(rawEntry);
      if (!decoded.ok) return decoded.response;
      if (seenHashes.has(decoded.value.processed.sha256)) continue;
      seenHashes.add(decoded.value.processed.sha256);
      dedupedEntries.push(decoded.value);
    }

    const cardId = randomUUID();
    const timestamp = now();
    const { finalImages, uploadedImages } = await persistPreparedImages(
      cardId,
      dedupedEntries,
      timestamp,
    );

    try {
      const created = await deps.productCards.create({
        id: cardId,
        status: "published",
        fields,
        sourceSessionId,
        revision: 1,
        images: finalImages,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return ok(created, 201);
    } catch (error) {
      await deleteCardStorageKeys(cardId, uploadedImages);
      throw error;
    }
  }

  async function handleUpdate(cardId: string, body: ProductCardUpdate): Promise<AppResponse> {
    const existing = await deps.productCards.get(cardId);
    if (!existing) return fail("PRODUCT_CARD_NOT_FOUND", 404);

    const existingImageById = new Map<string, ProductCardSupplierImage>(
      existing.supplierImages.map((image) => [image.id, image]),
    );

    let preparedEntries: PreparedImageEntry[];
    if (body.supplierImages === undefined) {
      preparedEntries = existing.supplierImages.map((image) => ({ kind: "existing", image }));
    } else {
      preparedEntries = [];
      const seenHashes = new Set<string>();

      for (const rawEntry of body.supplierImages) {
        if ("imageId" in rawEntry) {
          const matched = existingImageById.get(rawEntry.imageId);
          if (!matched) {
            return fail("PRODUCT_CARD_IMAGE_NOT_FOUND", 400);
          }
          if (seenHashes.has(matched.sha256)) continue;
          seenHashes.add(matched.sha256);
          preparedEntries.push({ kind: "existing", image: matched });
        } else {
          const decoded = await decodeNewImageUpload(rawEntry);
          if (!decoded.ok) return decoded.response;
          if (seenHashes.has(decoded.value.processed.sha256)) continue;
          seenHashes.add(decoded.value.processed.sha256);
          preparedEntries.push(decoded.value);
        }
      }
    }

    const timestamp = now();
    const { finalImages, uploadedImages } = await persistPreparedImages(
      cardId,
      preparedEntries,
      timestamp,
    );

    let updated: ProductCard | null;
    try {
      updated = await deps.productCards.update(cardId, {
        fields: productCardFieldsSchema.parse({ ...existing, ...body }),
        images: finalImages,
        updatedAt: timestamp,
      });
    } catch (error) {
      await deleteCardStorageKeys(cardId, uploadedImages);
      throw error;
    }

    if (!updated) {
      await deleteCardStorageKeys(cardId, uploadedImages);
      return fail("PRODUCT_CARD_NOT_FOUND", 404);
    }

    const keptIds = new Set(finalImages.map((image) => image.id));
    const removedImages = existing.supplierImages.filter((image) => !keptIds.has(image.id));
    if (removedImages.length > 0) {
      await deleteCardStorageKeys(cardId, removedImages);
    }

    return ok(updated);
  }

  async function handleSetStatus(cardId: string, status: ProductCardStatus): Promise<AppResponse> {
    const updated = await deps.productCards.setStatus(cardId, status, now());
    return updated ? ok(updated) : fail("PRODUCT_CARD_NOT_FOUND", 404);
  }

  async function handleDelete(cardId: string): Promise<AppResponse> {
    const deleted = await deps.productCards.delete(cardId);
    if (!deleted) return fail("PRODUCT_CARD_NOT_FOUND", 404);
    await deleteCardStorageKeys(cardId, deleted.supplierImages);
    return ok({ id: cardId });
  }

  async function handlePreviewImage(
    cardId: string,
    imageId: string,
    variant: "original" | "thumbnail",
  ): Promise<AppResponse> {
    const image = await deps.productCards.getImage(cardId, imageId);
    if (!image) return fail("PRODUCT_CARD_IMAGE_NOT_FOUND", 404);

    const key = variant === "original" ? image.originalObjectKey : image.thumbnailObjectKey;
    return previewStorageObject(deps.storage, key, {
      headers: { "cache-control": "no-store" }, data: null, missingCode: "INPUT_OBJECT_NOT_FOUND", readFailureCode: "INPUT_OBJECT_READ_FAILED",
    });
  }

  return {
    list: handleList, get: handleGet, create: handleCreate, update: handleUpdate,
    setStatus: handleSetStatus, delete: handleDelete, preview: handlePreviewImage,
  };
}
