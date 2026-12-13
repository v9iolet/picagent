import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { productCardCharLength } from "@picagent/shared/product-card";
import {
  PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS,
  PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES,
  PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE,
} from "@picagent/shared/product-onboarding";
import { ArrowUp, FileText, ImagePlus, LoaderCircle, Plus, X } from "lucide-react";
import { Button } from "../../components/shadcn/button";
import { Card } from "../../components/shadcn/card";
import { Textarea } from "../../components/shadcn/textarea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/shadcn/dropdown-menu";
import { cn } from "../../lib/utils";
import type { ProductCardSupplierImageDraft } from "../products/supplier-images";
import {
  formatByteSize,
  readComposerSupplierImages,
  readTxtAttachmentFiles,
  type PendingTxtAttachment,
} from "./onboarding-attachments";

function countUniqueSupplierImages(
  existing: ProductCardSupplierImageDraft[],
  pending: ProductCardSupplierImageDraft[],
): number {
  const seenHashes = new Set<string>();
  let count = 0;
  for (const image of [...existing, ...pending]) {
    if (image.sha256) {
      if (seenHashes.has(image.sha256)) continue;
      seenHashes.add(image.sha256);
    }
    count += 1;
  }
  return count;
}

export interface OnboardingComposerProps {
  variant: "hero" | "reply";
  message: string;
  onMessageChange: (next: string) => void;
  pendingImages: ProductCardSupplierImageDraft[];
  onPendingImagesChange: (next: ProductCardSupplierImageDraft[]) => void;
  pendingTxtFiles: PendingTxtAttachment[];
  onPendingTxtFilesChange: (next: PendingTxtAttachment[]) => void;
  existingSessionImages?: ProductCardSupplierImageDraft[];
  sending: boolean;
  onSubmit: () => void | Promise<void>;
  placeholder: string;
  submitLabel: string;
  sendingLabel?: string;
  guestPreview?: boolean;
  ariaLabel?: string;
}

export function OnboardingComposer({
  variant,
  message,
  onMessageChange,
  pendingImages,
  onPendingImagesChange,
  pendingTxtFiles,
  onPendingTxtFilesChange,
  existingSessionImages = [],
  sending,
  onSubmit,
  placeholder,
  submitLabel,
  guestPreview = false,
  sendingLabel = "提取中…",
  ariaLabel = "商品建档输入框",
}: OnboardingComposerProps) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const txtInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const sendingRef = useRef(sending);
  const pendingImagesRef = useRef(pendingImages);
  const pendingTxtFilesRef = useRef(pendingTxtFiles);
  const existingSessionImagesRef = useRef(existingSessionImages);
  const onPendingImagesChangeRef = useRef(onPendingImagesChange);
  const onPendingTxtFilesChangeRef = useRef(onPendingTxtFilesChange);

  sendingRef.current = sending;
  pendingImagesRef.current = pendingImages;
  pendingTxtFilesRef.current = pendingTxtFiles;
  existingSessionImagesRef.current = existingSessionImages;
  onPendingImagesChangeRef.current = onPendingImagesChange;
  onPendingTxtFilesChangeRef.current = onPendingTxtFilesChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [validationError, setValidationError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (sending && menuOpen) {
      setMenuOpen(false);
    }
  }, [sending, menuOpen]);

  const totalUniqueImages = useMemo(
    () => countUniqueSupplierImages(existingSessionImages, pendingImages),
    [existingSessionImages, pendingImages],
  );
  const tooManyImages = totalUniqueImages > PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES;
  const remainingImageSlots = Math.max(
    0,
    PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES - totalUniqueImages,
  );
  const remainingTxtSlots = Math.max(
    0,
    PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE - pendingTxtFiles.length,
  );

  const charCount = productCardCharLength(message.trim());
  const messageTooLong = charCount > PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS;
  const showCharCount =
    messageTooLong || charCount >= Math.ceil(PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS * 0.85);
  const hasPayload =
    message.trim().length > 0 || pendingImages.length > 0 || pendingTxtFiles.length > 0;
  const [readingFiles, setReadingFiles] = useState(0);
  async function readFiles(work: Promise<void>) {
    setReadingFiles(count => count + 1);
    try { await work; } finally { setReadingFiles(count => count - 1); }
  }
  const canSubmit = !readingFiles && !sending && (guestPreview || (hasPayload && !messageTooLong && !tooManyImages));

  const mergeAddedImages = (
    added: ProductCardSupplierImageDraft[],
    initialErrors: string[],
  ): string[] => {
    const latestPending = pendingImagesRef.current;
    const latestExisting = existingSessionImagesRef.current;
    const latestHashes = new Set<string>(
      [...latestExisting, ...latestPending]
        .map((item) => item.sha256)
        .filter((hash): hash is string => Boolean(hash)),
    );
    const currentUniqueCount = countUniqueSupplierImages(latestExisting, latestPending);
    const remainingSlots = Math.max(0, PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES - currentUniqueCount);
    const nextErrors = [...initialErrors];
    const safeAdded: ProductCardSupplierImageDraft[] = [];

    for (const item of added) {
      if (item.sha256 && latestHashes.has(item.sha256)) {
        nextErrors.push(`「${item.filename}」与已有图片重复，已自动去重`);
        continue;
      }
      if (safeAdded.length >= remainingSlots) {
        nextErrors.push(
          `同一建档会话最多累计上传 ${PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES} 张供应商参考图`,
        );
        break;
      }
      if (item.sha256) latestHashes.add(item.sha256);
      safeAdded.push(item);
    }

    if (safeAdded.length > 0) {
      const merged = [...latestPending, ...safeAdded];
      pendingImagesRef.current = merged;
      onPendingImagesChangeRef.current(merged);
    }
    return nextErrors;
  };

  const mergeAddedTxtFiles = (
    added: PendingTxtAttachment[],
    initialErrors: string[],
  ): string[] => {
    const latestTxt = pendingTxtFilesRef.current;
    const remainingSlots = Math.max(
      0,
      PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE - latestTxt.length,
    );
    const nextErrors = [...initialErrors];
    const safeAdded = added.slice(0, remainingSlots);
    if (added.length > remainingSlots) {
      nextErrors.push(
        `单次发送最多上传 ${PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE} 个 .txt 文件`,
      );
    }
    if (safeAdded.length > 0) {
      const merged = [...latestTxt, ...safeAdded];
      pendingTxtFilesRef.current = merged;
      onPendingTxtFilesChangeRef.current(merged);
    }
    return nextErrors;
  };

  const handleImageFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || sendingRef.current) return;
    setValidationError("");
    const { added, errors } = await readComposerSupplierImages(
      files,
      pendingImagesRef.current,
      existingSessionImagesRef.current,
    );
    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
    if (!mountedRef.current || sendingRef.current) return;
    const finalErrors = mergeAddedImages(added, errors);
    if (finalErrors.length > 0) {
      setValidationError(finalErrors.join("；"));
    }
  };

  const handleTxtFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || sendingRef.current) return;
    setValidationError("");
    const { added, errors } = await readTxtAttachmentFiles(files, pendingTxtFilesRef.current);
    if (txtInputRef.current) {
      txtInputRef.current.value = "";
    }
    if (!mountedRef.current || sendingRef.current) return;
    const finalErrors = mergeAddedTxtFiles(added, errors);
    if (finalErrors.length > 0) {
      setValidationError(finalErrors.join("；"));
    }
  };

  const handleMixedFiles = async (files: File[]) => {
    if (files.length === 0 || sendingRef.current) return;
    setValidationError("");

    const txtCandidates: File[] = [];
    const imageCandidates: File[] = [];
    const unsupported: string[] = [];

    for (const file of files) {
      if (/\.txt$/i.test(file.name) || file.type === "text/plain") {
        txtCandidates.push(file);
      } else if (
        file.type.startsWith("image/") ||
        /\.(?:jpe?g|png|webp)$/i.test(file.name)
      ) {
        imageCandidates.push(file);
      } else {
        unsupported.push(`「${file.name || "未命名文件"}」不支持，仅支持 JPG/PNG/WebP 图片或 .txt 纯文本`);
      }
    }

    const combinedErrors = [...unsupported];
    if (imageCandidates.length > 0) {
      const res = await readComposerSupplierImages(
        imageCandidates,
        pendingImagesRef.current,
        existingSessionImagesRef.current,
      );
      if (!mountedRef.current || sendingRef.current) return;
      combinedErrors.push(...mergeAddedImages(res.added, res.errors));
    }
    if (txtCandidates.length > 0) {
      const res = await readTxtAttachmentFiles(txtCandidates, pendingTxtFilesRef.current);
      if (!mountedRef.current || sendingRef.current) return;
      combinedErrors.push(...mergeAddedTxtFiles(res.added, res.errors));
    }
    if (!mountedRef.current || sendingRef.current) return;
    setValidationError(combinedErrors.join("；"));
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (sendingRef.current) return;
    const dropped = Array.from(event.dataTransfer.files);
    await readFiles(handleMixedFiles(dropped));
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (sendingRef.current) return;
    const clipboardFiles: File[] = [];
    if (event.clipboardData?.files?.length) {
      clipboardFiles.push(...Array.from(event.clipboardData.files));
    } else if (event.clipboardData?.items?.length) {
      for (const item of Array.from(event.clipboardData.items)) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) clipboardFiles.push(file);
        }
      }
    }
    if (clipboardFiles.length === 0) return;
    event.preventDefault();
    void readFiles(handleMixedFiles(clipboardFiles));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) {
      void onSubmit();
    }
  };

  const handleTriggerSubmit = () => {
    if (!canSubmit) return;
    setValidationError("");
    setMenuOpen(false);
    void onSubmit();
  };

  return <Card className={cn("grid-cols-1 gap-3 p-4 focus-within:border-primary",
    dragging && "border-primary bg-muted", variant === "hero" && "rounded-2xl p-5 shadow-md")}
    onDragOver={event => { event.preventDefault(); setDragging(true); }}
    onDragLeave={() => setDragging(false)} onDrop={handleDrop} onPaste={handlePaste}>
    {(!!pendingImages.length || !!pendingTxtFiles.length) &&
      <div className="flex max-h-36 flex-wrap gap-2 overflow-auto" aria-label="待发送附件">
        {pendingImages.map(image => <div className="flex max-w-48 items-center gap-2 rounded-md bg-muted p-1"
          key={image.localId} data-pending-image={image.filename}>
          <img src={image.previewUrl} alt={image.filename} className="size-12 rounded-md object-cover" />
          <span className="truncate text-xs" title={image.filename}>{image.filename}</span>
          <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label={"移除供应商图 " + image.filename}
            disabled={sending} onClick={() => onPendingImagesChange(pendingImages.filter(item => item !== image))}><X /></Button>
        </div>)}
        {pendingTxtFiles.map(txt => <div key={txt.localId} data-pending-txt={txt.filename}
          className="flex max-w-52 items-center gap-2 rounded-md bg-muted p-2">
          <FileText size={18} />
          <div className="grid min-w-0 text-xs">
            <strong className="truncate" title={txt.filename}>{txt.filename}</strong>
            <span className="text-muted-foreground">{txt.charCount} 字 · {formatByteSize(txt.byteLength)}</span>
          </div>
          <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label={"移除文本附件 " + txt.filename}
            disabled={sending} onClick={() => onPendingTxtFilesChange(pendingTxtFiles.filter(item => item !== txt))}><X /></Button>
        </div>)}
      </div>}
    <Textarea className="min-h-14 resize-none border-0 bg-transparent p-0 text-base! leading-relaxed! outline-none! focus-visible:ring-0"
      aria-label={ariaLabel} rows={variant === "hero" ? 4 : 2} value={message} disabled={sending} placeholder={placeholder}
      onChange={event => onMessageChange(event.target.value)} onKeyDown={handleKeyDown} />
    {(validationError || messageTooLong || tooManyImages) && <p role="alert" className="text-destructive wrap-anywhere">
      {messageTooLong ? `单条消息不能超过 ${PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS} 字（当前 ${charCount} 字）` :
        tooManyImages ? `同一建档会话最多累计上传 ${PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES} 张供应商参考图，请移除多余图片后再发送` : validationError}
    </p>}
    <div className="flex items-center gap-3">
      <input hidden type="file" ref={imageInputRef} aria-label="选择供应商参考图"
        accept="image/jpeg,image/png,image/webp" multiple disabled={sending || !remainingImageSlots}
        onChange={event => void readFiles(handleImageFiles(event.target.files))} />
      <input hidden type="file" ref={txtInputRef} aria-label="上传 .txt 文本附件" accept=".txt,text/plain"
        multiple disabled={sending || !remainingTxtSlots} onChange={event => void readFiles(handleTxtFiles(event.target.files))} />
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="rounded-full" size="icon" type="button" aria-label="添加附件" disabled={sending}><Plus /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side={variant === "hero" ? "bottom" : "top"} aria-label="上传附件菜单" aria-labelledby={undefined}>
          <DropdownMenuItem disabled={sending || !remainingImageSlots} onSelect={() => imageInputRef.current?.click()}>
            <ImagePlus size={18} /><div className="grid">上传供应商参考图
              <small className="text-muted-foreground">JPG/PNG/WebP，已传 {totalUniqueImages}/{PRODUCT_ONBOARDING_MAX_SUPPLIER_IMAGES} 张</small>
            </div>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={sending || !remainingTxtSlots} onSelect={() => txtInputRef.current?.click()}>
            <FileText size={18} /><div className="grid">上传文本资料
              <small className="text-muted-foreground">.txt，≤200KB（已选 {pendingTxtFiles.length}/{PRODUCT_ONBOARDING_MAX_TXT_FILES_PER_MESSAGE}）</small>
            </div>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="mr-auto text-xs text-muted-foreground">{showCharCount ? `${charCount}/${PRODUCT_ONBOARDING_MAX_MESSAGE_CHARS}` : "参考图或 .txt 资料"}</span>
      <Button type="button" className="rounded-full" disabled={!canSubmit} onClick={handleTriggerSubmit}>
        {sending ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}{sending ? sendingLabel : submitLabel}
      </Button>
    </div>
  </Card>;
}
