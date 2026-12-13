import * as z from "zod";
import {
  productCardFieldsSchema, productDraftFieldsSchema, productCardCharLength, withinProductCharLimit,
  PRODUCT_CARD_MAX_IMAGE_BASE64_CHARS, PRODUCT_CARD_MAX_SUPPLIER_IMAGES, PRODUCT_CARD_STATUSES,
} from "./product-card.js";
import {
  PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS, PRODUCT_ONBOARDING_MAX_TXT_FILE_BYTES,
  PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE, PRODUCT_ONBOARDING_STATUSES,
} from "./product-onboarding.js";
import { UUID_RE, uuidSchema } from "./validation.js";

function offset(value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  return z.string().trim().regex(/^\d*$/, "INVALID_PAGINATION").optional()
    .transform(raw => raw ? Number(raw) : value)
    .refine(n => Number.isSafeInteger(n) && n >= min && n <= max, "INVALID_PAGINATION");
}

export const productCardListSchema = z.object({
  keyword: z.string().trim().default(""),
  status: z.string("PRODUCT_CARD_INVALID_STATUS").trim().pipe(z.enum([...PRODUCT_CARD_STATUSES, "all"], "PRODUCT_CARD_INVALID_STATUS")).default("published"),
  limit: offset(24, 1, 100), offset: offset(0, 0),
});
export const onboardingListSchema = z.object({
  status: z.string("PRODUCT_ONBOARDING_INVALID_STATUS").trim().pipe(z.enum([...PRODUCT_ONBOARDING_STATUSES, "all"], "PRODUCT_ONBOARDING_INVALID_STATUS")).default("all"),
  limit: offset(20, 1, 100), offset: offset(0, 0),
});

export const productParamsSchema = z.object({ id: uuidSchema });
export const productPreviewSchema = productParamsSchema.extend({
  imageId: uuidSchema, variant: z.enum(["original", "thumbnail"]),
});
export const productCardStatusSchema = z.enum(PRODUCT_CARD_STATUSES);

const dataUrl = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i;
const invalidImage = "PRODUCT_CARD_INVALID_IMAGES";
const imageText = z.string(invalidImage).trim();
const imageInput = z.object({
  filename: imageText.optional(), mimeType: imageText.optional(), bytesBase64: imageText.nullish(),
  imageId: imageText.optional(), id: imageText.optional(),
}, invalidImage);

const upload = imageInput.transform((item, ctx) => {
  const raw = item.bytesBase64 ?? "";
  const prefix = dataUrl.exec(raw);
  const base64 = prefix ? raw.slice(prefix[0].length).trim() : raw;
  const mimeType = (item.mimeType || prefix?.[1])?.toLowerCase();
  if (!item.filename || !base64 || !mimeType || base64.length > PRODUCT_CARD_MAX_IMAGE_BASE64_CHARS) {
    ctx.addIssue({ code: "custom", message: base64.length > PRODUCT_CARD_MAX_IMAGE_BASE64_CHARS ? "IMAGE_TOO_LARGE" : invalidImage });
    return z.NEVER;
  }
  return { filename: item.filename, mimeType, base64 };
});
export type SupplierUpload = z.output<typeof upload>;

function imagePatch(notFound: string) {
  return imageInput.transform((item, ctx) => {
    const ref = item.imageId ?? item.id;
    if (ref !== undefined) {
      if (item.bytesBase64 != null || !UUID_RE.test(ref)) {
        ctx.addIssue({ code: "custom", message: item.bytesBase64 != null ? invalidImage : notFound });
        return z.NEVER;
      }
      return { imageId: ref.toLowerCase() };
    }
    const result = upload.safeParse(item);
    if (result.success) return result.data;
    ctx.addIssue({ code: "custom", message: result.error.issues[0].message });
    return z.NEVER;
  });
}

function images<T extends z.ZodType>(item: T, onboarding = false) {
  return z.array(item, invalidImage).max(PRODUCT_CARD_MAX_SUPPLIER_IMAGES,
    onboarding ? "PRODUCT_ONBOARDING_TOO_MANY_IMAGES" : "PRODUCT_CARD_TOO_MANY_IMAGES");
}

export const productCardCreateSchema = productCardFieldsSchema.extend({
  sourceSessionId: z.string("PRODUCT_CARD_VALIDATION_FAILED").trim()
    .refine(id => !id || UUID_RE.test(id), "PRODUCT_CARD_VALIDATION_FAILED").nullish()
    .transform(id => id?.toLowerCase() || null),
  supplierImages: images(upload).nullish().transform(list => list ?? []),
});
export const productCardUpdateSchema = productCardFieldsSchema.partial().extend({
  supplierImages: images(imagePatch("PRODUCT_CARD_IMAGE_NOT_FOUND")).optional(),
});
export type ProductCardCreate = z.output<typeof productCardCreateSchema>;
export type ProductCardUpdate = z.output<typeof productCardUpdateSchema>;

const invalidTxt = "PRODUCT_ONBOARDING_INVALID_TXT_FILE";
const tooLarge = "PRODUCT_ONBOARDING_TXT_TOO_LARGE";
const invalidUtf8 = "PRODUCT_ONBOARDING_TXT_INVALID_UTF8";
const maxEncoded = Math.ceil(PRODUCT_ONBOARDING_MAX_TXT_FILE_BYTES / 3) * 4;
// Allow tabs, CR and LF, reject binary controls, DEL and replacement characters.
const disallowed = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFD]/;
const txtFile = z.object({
  filename: z.string(invalidTxt).trim().regex(/\.txt$/i, invalidTxt),
  bytesBase64: z.string(invalidTxt).optional(), content: z.string(invalidTxt).optional(),
}, invalidTxt).transform(({ filename, bytesBase64, content }, ctx) => {
  function reject(message: string): never {
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  }
  let bytes: Uint8Array;
  if (bytesBase64 !== undefined) {
    const encoded = bytesBase64.trim().replace(dataUrl, "").replace(/\s+/g, "");
    if (encoded.length > maxEncoded) return reject(tooLarge);
    if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return reject(invalidTxt);
    bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  } else {
    if (content && content.length > PRODUCT_ONBOARDING_MAX_TXT_FILE_BYTES) return reject(tooLarge);
    bytes = new TextEncoder().encode(content ?? "");
  }
  if (bytes.length > PRODUCT_ONBOARDING_MAX_TXT_FILE_BYTES) return reject(tooLarge);
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, ""); }
  catch { return reject(invalidUtf8); }
  if (disallowed.test(text)) return reject(invalidUtf8);
  if (!text.trim()) return reject(invalidTxt);
  return { kind: "txt" as const, filename, byteLength: bytes.length, charCount: productCardCharLength(text), content: text };
});

export const onboardingTxtSchema = z.array(txtFile, invalidTxt)
  .max(PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE, "PRODUCT_ONBOARDING_TOO_MANY_TXT_FILES").nullish();

const emptyMessage = "PRODUCT_ONBOARDING_EMPTY_MESSAGE";
const message = z.string(emptyMessage).trim().refine(value =>
  withinProductCharLimit(value, PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS), "PRODUCT_ONBOARDING_MESSAGE_TOO_LONG").nullish();
const title = z.string().trim().nullish().transform(value => value || undefined);
const turnImages = images(upload, true).nullish();
export const onboardingTurnSchema = z.object({
  message, content: message, title, txtFiles: onboardingTxtSchema, textFiles: onboardingTxtSchema,
  supplierImages: turnImages, images: turnImages,
}, emptyMessage).transform(body => ({
  message: (body.message === undefined ? body.content : body.message) ?? "",
  title: body.title,
  txtFiles: (body.txtFiles === undefined ? body.textFiles : body.txtFiles) ?? [],
  supplierImages: (body.supplierImages === undefined ? body.images : body.supplierImages) ?? [],
})).refine(turn => !!(turn.message || turn.txtFiles.length || turn.supplierImages.length), emptyMessage);

export const onboardingDraftSchema = productDraftFieldsSchema.extend({
  draftCard: productDraftFieldsSchema.optional(), title,
  supplierImages: images(imagePatch("PRODUCT_ONBOARDING_IMAGE_NOT_FOUND"), true).optional(),
}).transform(({ draftCard, title, supplierImages, ...fields }) => ({
  title, supplierImages, draftCard: draftCard ?? fields,
}));
export type OnboardingTurn = z.output<typeof onboardingTurnSchema>;
export type OnboardingDraft = z.output<typeof onboardingDraftSchema>;
