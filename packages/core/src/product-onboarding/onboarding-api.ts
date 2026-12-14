import { randomUUID } from "node:crypto";
import {
  emptyProductCardFields,
  getMissingRequiredProductCardFields,
  PRODUCT_CARD_REQUIRED_FIELDS,
  validateProductCardFields,
} from "@picagent/shared/product-card";
import {
  buildProductOnboardingImagePreviewUrl,
  PRODUCT_ONBOARDING_DEFAULT_TITLE,
  PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES,
  type ProductOnboardingAttachment,
  type ProductOnboardingDraftImage,
  type ProductOnboardingTxtAttachment,
} from "@picagent/shared/product-onboarding";
import { previewStorageObject } from "../http/binary-response.js";
import { fail } from "../api-errors.js";
import { now, ok, type AppResponse } from "../api-response.js";
import { decodeNewImageUpload, type PreparedNewUpload } from "../supplier-image.js";
import { onboardingTxtSchema, type OnboardingDraft, type OnboardingTurn } from "@picagent/shared/product-schemas";
import { validationError } from "@picagent/shared/validation";
import type {
  LlmClient,
  ProductCardRepository,
  ProductOnboardingLlmHistoryItem,
  ProductOnboardingLlmImage,
  PromptRepository,
  StorageAdapter,
  StoredProductCardImage,
} from "../types.js";
import {
  ProductOnboardingPromptError,
  resolveProductOnboardingTemplate,
  resolveSessionTitle,
  runProductOnboardingExtraction,
} from "./onboarding-prompt.js";
import type {
  ProductOnboardingRepository,
  StoredOnboardingDraftImage,
} from "./onboarding-repository.js";

interface PreparedExistingDraftImage {
  kind: "existing";
  image: StoredOnboardingDraftImage;
}

type PreparedDraftImageEntry = PreparedNewUpload | PreparedExistingDraftImage;

export function validateAndDecodeTxtAttachments(
  rawList: unknown,
): { ok: true; value: ProductOnboardingTxtAttachment[] } | { ok: false; response: AppResponse } {
  const result = onboardingTxtSchema.safeParse(rawList);
  if (result.success) return { ok: true, value: result.data ?? [] };
  return { ok: false, response: fail(validationError(result.error).code) };
}

function toStoredDraftImage(image: ProductOnboardingDraftImage): StoredOnboardingDraftImage {
  return {
    id: image.id,
    ordinal: image.ordinal,
    originalObjectKey: image.originalObjectKey,
    thumbnailObjectKey: image.thumbnailObjectKey,
    sha256: image.sha256,
    width: image.width,
    height: image.height,
    mimeType: image.mimeType,
    originalFilename: image.originalFilename,
    createdAt: image.createdAt,
  };
}

function buildConversationHistory(
  messages: Array<{ role: "user" | "assistant"; content: string; attachments: ProductOnboardingAttachment[] }>,
): ProductOnboardingLlmHistoryItem[] {
  return messages.map((msg) => {
    const txtAttachments = msg.attachments
      .filter((att): att is ProductOnboardingTxtAttachment => att.kind === "txt")
      .map(({ filename, charCount, content }) => ({ filename, charCount, content }));
    const imageFilenames = msg.attachments
      .filter((att) => att.kind === "image")
      .map((att) => att.filename);
    return {
      role: msg.role,
      content: msg.content,
      ...(txtAttachments.length > 0 ? { txtAttachments } : {}),
      ...(imageFilenames.length > 0 ? { imageFilenames } : {}),
    };
  });
}

function mapLlmError(error: unknown): AppResponse {
  if (error instanceof ProductOnboardingPromptError) {
    const status = error.code === "PRODUCT_ONBOARDING_LLM_NOT_SUPPORTED" ? 503 : 502;
    return fail(error.code, status, error.details[0] ?? undefined);
  }
  const message = error instanceof Error ? error.message : "LLM_PROVIDER_FAILED";
  if (message === "LLM_NOT_CONFIGURED") return fail("LLM_NOT_CONFIGURED", 503);
  if (message === "LLM_TIMEOUT") return fail("LLM_TIMEOUT", 504);
  if (message === "LLM_INVALID_JSON_RESPONSE" || message === "LLM_EMPTY_RESPONSE") {
    return fail("PRODUCT_ONBOARDING_OUTPUT_INVALID", 502);
  }
  return fail("LLM_PROVIDER_FAILED", 502);
}

export function createProductOnboardingApi(deps: {
  sessions: ProductOnboardingRepository;
  productCards: ProductCardRepository;
  storage: StorageAdapter;
  prompts?: PromptRepository;
  resolveVision: () => Promise<LlmClient | undefined>;
}) {
  async function deleteSessionStorageKeys(
    sessionId: string,
    images: Array<{ originalObjectKey: string; thumbnailObjectKey: string }>,
  ): Promise<void> {
    const prefix = `product-onboarding/${sessionId}/images/`;
    const keys = images
      .flatMap((img) => [img.originalObjectKey, img.thumbnailObjectKey])
      .filter((key) => key.startsWith(prefix));
    await Promise.all(keys.map((key) => deps.storage.delete(key).catch(() => undefined)));
  }

  async function deleteCardStorageKeys(
    cardId: string,
    images: Array<{ originalObjectKey: string; thumbnailObjectKey: string }>,
  ): Promise<void> {
    const prefix = `product-cards/${cardId}/images/`;
    const keys = images
      .flatMap((img) => [img.originalObjectKey, img.thumbnailObjectKey])
      .filter((key) => key.startsWith(prefix));
    await Promise.all(keys.map((key) => deps.storage.delete(key).catch(() => undefined)));
  }

  async function persistPreparedDraftImages(
    sessionId: string,
    entries: PreparedDraftImageEntry[],
    createdAt: string,
  ): Promise<{
    finalImages: StoredOnboardingDraftImage[];
    uploadedImages: StoredOnboardingDraftImage[];
  }> {
    const finalImages: StoredOnboardingDraftImage[] = [];
    const uploadedImages: StoredOnboardingDraftImage[] = [];

    try {
      for (const [index, entry] of entries.entries()) {
        const ordinal = index + 1;
        if (entry.kind === "existing") {
          finalImages.push({
            ...entry.image,
            ordinal,
          });
          continue;
        }

        const imageId = randomUUID();
        const prefix = `product-onboarding/${sessionId}/images/${imageId}`;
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

        const stored: StoredOnboardingDraftImage = {
          id: imageId,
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
      await deleteSessionStorageKeys(sessionId, uploadedImages);
      throw error;
    }
  }

  async function loadThumbnailsForLlm(
    images: StoredOnboardingDraftImage[],
  ): Promise<ProductOnboardingLlmImage[]> {
    const loaded: ProductOnboardingLlmImage[] = [];
    for (const image of [...images].sort((a, b) => a.ordinal - b.ordinal)) {
      const thumb =
        (await deps.storage.get(image.thumbnailObjectKey).catch(() => null)) ??
        (await deps.storage.get(image.originalObjectKey).catch(() => null));
      if (!thumb) continue;
      loaded.push({
        id: image.id,
        ordinal: image.ordinal,
        filename: image.originalFilename,
        mimeType: thumb.contentType,
        bytes: thumb.bytes,
      });
    }
    return loaded;
  }

  async function parseTurnPayload(
    body: OnboardingTurn,
    existingImages: StoredOnboardingDraftImage[],
  ): Promise<
    | {
        ok: true;
        value: {
          message: string;
          explicitTitle?: string;
          txtAttachments: ProductOnboardingTxtAttachment[];
          preparedEntries: PreparedDraftImageEntry[];
          turnImageRefs: Array<{ sha256: string; filename: string; mimeType: string }>;
          hasNewImages: boolean;
        };
      }
    | { ok: false; response: AppResponse }
  > {
    const { message, title: explicitTitle, txtFiles: txtAttachments, supplierImages } = body;
    const preparedEntries: PreparedDraftImageEntry[] = existingImages.map((image) => ({
      kind: "existing",
      image,
    }));
    const seenHashes = new Set<string>(existingImages.map((image) => image.sha256));
    const turnImageRefs: Array<{ sha256: string; filename: string; mimeType: string }> = [];
    let hasNewImages = false;

    for (const rawEntry of supplierImages) {
      const decoded = await decodeNewImageUpload(rawEntry);
      if (!decoded.ok) return decoded;
      turnImageRefs.push({
        sha256: decoded.value.processed.sha256,
        filename: decoded.value.filename,
        mimeType: decoded.value.processed.mimeType,
      });
      if (seenHashes.has(decoded.value.processed.sha256)) {
        continue;
      }
      if (preparedEntries.length >= PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES) {
        return { ok: false, response: fail("PRODUCT_ONBOARDING_TOO_MANY_IMAGES", 400) };
      }
      seenHashes.add(decoded.value.processed.sha256);
      preparedEntries.push(decoded.value);
      hasNewImages = true;
    }

    return {
      ok: true,
      value: {
        message,
        explicitTitle,
        txtAttachments,
        preparedEntries,
        turnImageRefs,
        hasNewImages,
      },
    };
  }

  function buildTurnAttachments(
    sessionId: string,
    txtAttachments: ProductOnboardingTxtAttachment[],
    turnImageRefs: Array<{ sha256: string; filename: string; mimeType: string }>,
    finalImages: StoredOnboardingDraftImage[],
  ): ProductOnboardingAttachment[] {
    const byHash = new Map(finalImages.map((img) => [img.sha256, img]));
    const attachments: ProductOnboardingAttachment[] = [...txtAttachments];
    const seenRefIds = new Set<string>();
    for (const ref of turnImageRefs) {
      const matched = byHash.get(ref.sha256);
      if (!matched || seenRefIds.has(matched.id)) continue;
      seenRefIds.add(matched.id);
      attachments.push({
        kind: "image",
        imageId: matched.id,
        filename: matched.originalFilename,
        mimeType: matched.mimeType,
        thumbnailPreviewUrl: buildProductOnboardingImagePreviewUrl(
          sessionId,
          matched.id,
          "thumbnail",
        ),
      });
    }
    return attachments;
  }

  async function handleList(query: Parameters<ProductOnboardingRepository["list"]>[0]) {
    return ok(await deps.sessions.list(query));
  }

  async function handleGet(sessionId: string): Promise<AppResponse> {
    const session = await deps.sessions.get(sessionId);
    return session ? ok(session) : fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
  }

  async function handleCreateSession(body: OnboardingTurn): Promise<AppResponse> {
    const parsedTurn = await parseTurnPayload(body, []);
    if (!parsedTurn.ok) return parsedTurn.response;

    const llm = await deps.resolveVision();
    if (!llm) return fail("LLM_NOT_CONFIGURED", 503);
    if (!llm.generateProductOnboarding) {
      return fail("PRODUCT_ONBOARDING_LLM_NOT_SUPPORTED", 503);
    }

    const template = deps.prompts
      ? await resolveProductOnboardingTemplate(deps.prompts)
      : null;
    if (!template) return fail("PRODUCT_ONBOARDING_TEMPLATE_NOT_FOUND", 503);

    const sessionId = randomUUID();
    const createdAt = now();
    const { finalImages, uploadedImages } = await persistPreparedDraftImages(
      sessionId,
      parsedTurn.value.preparedEntries,
      createdAt,
    );

    try {
      const llmImages = await loadThumbnailsForLlm(finalImages);
      const initialDraft = emptyProductCardFields();
      const extraction = await runProductOnboardingExtraction({
        requestId: randomUUID(),
        llm,
        template,
        currentDraftCard: initialDraft,
        missingRequiredFields: getMissingRequiredProductCardFields(initialDraft),
        conversationHistory: [],
        latestUserMessage: parsedTurn.value.message,
        txtAttachments: parsedTurn.value.txtAttachments.map(
          ({ filename, byteLength, charCount, content }) => ({
            filename,
            byteLength,
            charCount,
            content,
          }),
        ),
        supplierImages: llmImages,
        hasNewImages: parsedTurn.value.hasNewImages,
      });

      const title = resolveSessionTitle(
        PRODUCT_ONBOARDING_DEFAULT_TITLE,
        "",
        extraction.mergedDraftCard.name,
        parsedTurn.value.explicitTitle,
      );
      const replyTimestamp = now();
      const userAttachments = buildTurnAttachments(
        sessionId,
        parsedTurn.value.txtAttachments,
        parsedTurn.value.turnImageRefs,
        finalImages,
      );

      const session = await deps.sessions.createWithMessages({
        id: sessionId,
        title,
        draftCard: extraction.mergedDraftCard,
        draftImages: finalImages,
        missingRequiredFields: extraction.authoritativeMissingRequiredFields,
        messages: [
          {
            id: randomUUID(),
            role: "user",
            content: parsedTurn.value.message,
            attachments: userAttachments,
            templateVersionId: null,
            modelSnapshot: null,
            createdAt,
          },
          {
            id: randomUUID(),
            role: "assistant",
            content: extraction.reply,
            attachments: [],
            templateVersionId: template.templateVersionId,
            modelSnapshot: {
              provider: llm.provider,
              model: llm.model,
              isFake: llm.isFake,
              ...(llm.channel ? { channel: llm.channel } : {}),
            },
            createdAt: replyTimestamp,
          },
        ],
        createdAt,
        updatedAt: replyTimestamp,
      });
      return ok(session, 201);
    } catch (error) {
      await deleteSessionStorageKeys(sessionId, uploadedImages);
      return mapLlmError(error);
    }
  }

  async function handlePostMessage(sessionId: string, body: OnboardingTurn): Promise<AppResponse> {
    const existing = await deps.sessions.get(sessionId);
    if (!existing) return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
    if (existing.status === "completed") {
      return fail("PRODUCT_ONBOARDING_SESSION_COMPLETED", 409);
    }

    const existingStoredImages = existing.supplierImages.map(toStoredDraftImage);
    const parsedTurn = await parseTurnPayload(body, existingStoredImages);
    if (!parsedTurn.ok) return parsedTurn.response;

    const llm = await deps.resolveVision();
    if (!llm) return fail("LLM_NOT_CONFIGURED", 503);
    if (!llm.generateProductOnboarding) {
      return fail("PRODUCT_ONBOARDING_LLM_NOT_SUPPORTED", 503);
    }

    const template = deps.prompts
      ? await resolveProductOnboardingTemplate(deps.prompts)
      : null;
    if (!template) return fail("PRODUCT_ONBOARDING_TEMPLATE_NOT_FOUND", 503);

    const turnTimestamp = now();
    const { finalImages, uploadedImages } = await persistPreparedDraftImages(
      sessionId,
      parsedTurn.value.preparedEntries,
      turnTimestamp,
    );

    try {
      const llmImages = await loadThumbnailsForLlm(finalImages);
      const extraction = await runProductOnboardingExtraction({
        requestId: randomUUID(),
        llm,
        template,
        currentDraftCard: existing.draftCard,
        missingRequiredFields: existing.missingRequiredFields,
        conversationHistory: buildConversationHistory(existing.messages),
        latestUserMessage: parsedTurn.value.message,
        txtAttachments: parsedTurn.value.txtAttachments.map(
          ({ filename, byteLength, charCount, content }) => ({
            filename,
            byteLength,
            charCount,
            content,
          }),
        ),
        supplierImages: llmImages,
        hasNewImages: parsedTurn.value.hasNewImages,
      });

      const title = resolveSessionTitle(
        existing.title,
        existing.draftCard.name,
        extraction.mergedDraftCard.name,
        parsedTurn.value.explicitTitle,
      );
      const replyTimestamp = now();
      const userAttachments = buildTurnAttachments(
        sessionId,
        parsedTurn.value.txtAttachments,
        parsedTurn.value.turnImageRefs,
        finalImages,
      );

      const appended = await deps.sessions.appendTurn(sessionId, {
        title,
        draftCard: extraction.mergedDraftCard,
        draftImages: finalImages,
        missingRequiredFields: extraction.authoritativeMissingRequiredFields,
        messages: [
          {
            id: randomUUID(),
            role: "user",
            content: parsedTurn.value.message,
            attachments: userAttachments,
            templateVersionId: null,
            modelSnapshot: null,
            createdAt: turnTimestamp,
          },
          {
            id: randomUUID(),
            role: "assistant",
            content: extraction.reply,
            attachments: [],
            templateVersionId: template.templateVersionId,
            modelSnapshot: {
              provider: llm.provider,
              model: llm.model,
              isFake: llm.isFake,
              ...(llm.channel ? { channel: llm.channel } : {}),
            },
            createdAt: replyTimestamp,
          },
        ],
        updatedAt: replyTimestamp,
      });

      if (!appended) {
        await deleteSessionStorageKeys(sessionId, uploadedImages);
        return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
      }
      if ("conflict" in appended) {
        await deleteSessionStorageKeys(sessionId, uploadedImages);
        return fail("PRODUCT_ONBOARDING_SESSION_COMPLETED", 409);
      }

      return ok(appended.session);
    } catch (error) {
      await deleteSessionStorageKeys(sessionId, uploadedImages);
      return mapLlmError(error);
    }
  }

  async function handlePatchDraft(sessionId: string, body: OnboardingDraft): Promise<AppResponse> {
    const existing = await deps.sessions.get(sessionId);
    if (!existing) return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
    if (existing.status === "completed") {
      return fail("PRODUCT_ONBOARDING_SESSION_COMPLETED", 409);
    }

    const draftCard = { ...existing.draftCard, ...body.draftCard };
    const existingStoredImages = existing.supplierImages.map(toStoredDraftImage);
    const existingImageById = new Map(existingStoredImages.map((image) => [image.id, image]));

    let preparedEntries: PreparedDraftImageEntry[];
    if (body.supplierImages === undefined) {
      preparedEntries = existingStoredImages.map((image) => ({ kind: "existing", image }));
    } else {
      preparedEntries = [];
      const seenHashes = new Set<string>();
      for (const rawEntry of body.supplierImages) {
        if ("imageId" in rawEntry) {
          const matched = existingImageById.get(rawEntry.imageId);
          if (!matched) {
            return fail("PRODUCT_ONBOARDING_IMAGE_NOT_FOUND", 400);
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
    const { finalImages, uploadedImages } = await persistPreparedDraftImages(
      sessionId,
      preparedEntries,
      timestamp,
    );

    const explicitTitle =
      typeof body.title === "string" && body.title.trim() ? body.title.trim() : undefined;
    const nextTitle = resolveSessionTitle(
      existing.title,
      existing.draftCard.name,
      draftCard.name,
      explicitTitle,
    );
    const missingRequiredFields = getMissingRequiredProductCardFields(draftCard);

    let updated: Awaited<ReturnType<ProductOnboardingRepository["updateDraft"]>>;
    try {
      updated = await deps.sessions.updateDraft(sessionId, {
        title: nextTitle,
        draftCard,
        draftImages: finalImages,
        missingRequiredFields,
        updatedAt: timestamp,
      });
    } catch (error) {
      await deleteSessionStorageKeys(sessionId, uploadedImages);
      throw error;
    }

    if (!updated) {
      await deleteSessionStorageKeys(sessionId, uploadedImages);
      return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
    }
    if ("conflict" in updated) {
      await deleteSessionStorageKeys(sessionId, uploadedImages);
      return fail("PRODUCT_ONBOARDING_SESSION_COMPLETED", 409);
    }

    const keptIds = new Set(finalImages.map((image) => image.id));
    const removedImages = existingStoredImages.filter((image) => !keptIds.has(image.id));
    if (removedImages.length > 0) {
      await deleteSessionStorageKeys(sessionId, removedImages);
    }

    return ok(updated.session);
  }

  async function handlePublish(sessionId: string): Promise<AppResponse> {
    const session = await deps.sessions.get(sessionId);
    if (!session) return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);

    if (session.status === "completed") {
      const productCard = session.productCardId
        ? await deps.productCards.get(session.productCardId)
        : null;
      return ok({ session, productCard });
    }

    const validation = validateProductCardFields(session.draftCard);
    if (!validation.ok) {
      const missingSet = new Set(validation.missingFields);
      const orderedMissing = PRODUCT_CARD_REQUIRED_FIELDS.filter((field) => missingSet.has(field));
      return fail(validation.code, 400, validation.message, {
        missingFields: orderedMissing,
        details: { missingFields: orderedMissing, fieldErrors: validation.fieldErrors },
      });
    }

    const cardId = randomUUID();
    const timestamp = now();
    const migratedImages: StoredProductCardImage[] = [];

    try {
      const orderedDraftImages = [...session.supplierImages].sort((a, b) => a.ordinal - b.ordinal);
      for (const [index, draftImage] of orderedDraftImages.entries()) {
        const originalObj = await deps.storage.get(draftImage.originalObjectKey);
        const thumbnailObj = await deps.storage.get(draftImage.thumbnailObjectKey);
        if (!originalObj || !thumbnailObj) {
          await deleteCardStorageKeys(cardId, migratedImages);
          return fail("INPUT_OBJECT_NOT_FOUND", 404);
        }

        const newImageId = randomUUID();
        const prefix = `product-cards/${cardId}/images/${newImageId}`;
        const originalObjectKey = `${prefix}/original`;
        const thumbnailObjectKey = `${prefix}/thumbnail`;

        await deps.storage.put({
          key: originalObjectKey,
          bytes: originalObj.bytes,
          contentType: originalObj.contentType,
        });
        await deps.storage.put({
          key: thumbnailObjectKey,
          bytes: thumbnailObj.bytes,
          contentType: thumbnailObj.contentType,
        });

        migratedImages.push({
          id: newImageId,
          productCardId: cardId,
          ordinal: index + 1,
          originalObjectKey,
          thumbnailObjectKey,
          sha256: draftImage.sha256,
          width: draftImage.width,
          height: draftImage.height,
          mimeType: draftImage.mimeType,
          originalFilename: draftImage.originalFilename,
          createdAt: timestamp,
        });
      }

      const createdCard = await deps.productCards.create({
        id: cardId,
        status: "published",
        fields: validation.value,
        sourceSessionId: session.id,
        revision: 1,
        images: migratedImages,
        createdAt: timestamp,
        updatedAt: timestamp,
      });

      const completed = await deps.sessions.markCompleted(session.id, createdCard.id, timestamp);
      if (!completed) {
        await deps.productCards.delete(createdCard.id).catch(() => undefined);
        await deleteCardStorageKeys(cardId, migratedImages);
        return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
      }

      if (completed.alreadyCompleted) {
        // Another concurrent publish beat us: clean up the duplicate card and return the original.
        await deps.productCards.delete(createdCard.id).catch(() => undefined);
        await deleteCardStorageKeys(cardId, migratedImages);
        const existingCard = completed.session.productCardId
          ? await deps.productCards.get(completed.session.productCardId)
          : null;
        return ok({ session: completed.session, productCard: existingCard });
      }

      return ok({ session: completed.session, productCard: createdCard });
    } catch (error) {
      await deps.productCards.delete(cardId).catch(() => undefined);
      await deleteCardStorageKeys(cardId, migratedImages);
      throw error;
    }
  }

  async function handleDelete(sessionId: string): Promise<AppResponse> {
    const deleted = await deps.sessions.delete(sessionId);
    if (!deleted) return fail("PRODUCT_ONBOARDING_SESSION_NOT_FOUND", 404);
    await deleteSessionStorageKeys(sessionId, deleted.supplierImages);
    return ok({ id: sessionId });
  }

  async function handlePreviewImage(
    sessionId: string,
    imageId: string,
    variant: "original" | "thumbnail",
  ): Promise<AppResponse> {
    const image = await deps.sessions.getDraftImage(sessionId, imageId);
    if (!image) return fail("PRODUCT_ONBOARDING_IMAGE_NOT_FOUND", 404);

    const key = variant === "original" ? image.originalObjectKey : image.thumbnailObjectKey;
    return previewStorageObject(deps.storage, key, {
      headers: { "cache-control": "no-store" }, data: null, missingCode: "INPUT_OBJECT_NOT_FOUND", readFailureCode: "INPUT_OBJECT_READ_FAILED",
    });
  }

  return {
    list: handleList, get: handleGet, create: handleCreateSession, postMessage: handlePostMessage,
    patchDraft: handlePatchDraft, publish: handlePublish, delete: handleDelete, preview: handlePreviewImage,
  };
}
