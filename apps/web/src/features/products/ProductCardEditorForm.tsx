import { useEffect, useState, type ReactNode } from "react";
import * as z from "zod";
import { ChevronDown, Plus, X } from "lucide-react";
import {
  PRODUCT_CARD_FIELD_LABELS as labels, PRODUCT_CARD_FIELD_LIMITS as limits, PRODUCT_CARD_NO_EXTRA_ACCESSORIES_TEXT,
  PRODUCT_CARD_OPTIONAL_FIELDS, PRODUCT_CARD_REQUIRED_FIELDS, productCardCharLength, productCardFieldFailure,
  productCardFieldsSchema, type ProductCardFields, type ProductCardFieldKey,
} from "@picagent/shared/product-card";
import { ApiHttpError } from "../../api/http";
import { Button } from "../../components/shadcn/button";
import { Input } from "../../components/shadcn/input";
import { Label } from "../../components/shadcn/label";
import { Textarea } from "../../components/shadcn/textarea";
import { useZodForm } from "../../lib/form";
import { cn } from "../../lib/utils";
import { SupplierImages } from "./SupplierImages";
import type { ProductCardSupplierImageDraft } from "./supplier-images";

const schema = z.preprocess((fields: ProductCardFields) => fields, productCardFieldsSchema);
const inputStyle = "min-w-0 focus:border-primary! disabled:opacity-100 disabled:bg-muted";
const hints = {
  name: "例如 双层真空不锈钢保温杯 500ml",
  specifications: "容量、功率、尺寸、重量或接口参数",
  materialsCraft: "主体材质、表面处理和结构细节",
  audienceScenarios: "目标人群与典型使用场景",
  packageContents: "列出包装内的商品和配件数量",
  painPointsComparison: "常见痛点与本品实测数据",
  usageDemoHighlights: "使用步骤或适合动态演示的细节",
  certificationsProhibitions: "质检认证及文案禁用词",
};

function Counter({ name, value, max, inline }: { name: string; value: string; max: number; inline?: boolean }) {
  const length = productCardCharLength(value.trim());
  const idle = inline ? "hidden group-focus-within:inline" : "invisible group-focus-within:visible";
  return <span data-char-counter={name} className={cn("ml-auto shrink-0 text-xs tabular-nums",
    length > max ? "text-destructive" : ["text-muted-foreground", idle])}>{length}/{max}</span>;
}

function ErrorText({ id, message }: { id: string; message?: string }) {
  return message ? <p id={id + "-error"} className="text-xs text-destructive" role="alert">{message}</p> : null;
}

export function ProductCardEditorForm({
  fields, supplierImages, onFieldsChange, onSupplierImagesChange, onSubmit, submitLabel,
  submitting = false, disabled = false, readOnly = false, topSlot, footerExtra, idPrefix, error,
}: {
  fields: ProductCardFields; supplierImages: ProductCardSupplierImageDraft[];
  onFieldsChange?(fields: ProductCardFields): void; onSupplierImagesChange(images: ProductCardSupplierImageDraft[]): void;
  onSubmit(fields: ProductCardFields): void; submitLabel: string; submitting?: boolean; disabled?: boolean;
  readOnly?: boolean; topSlot?: ReactNode; footerExtra?: ReactNode; idPrefix: string; error?: Error | null;
}) {
  const form = useZodForm(schema, { defaultValues: fields });
  const values = form.watch();
  const points = values.sellingPoints.length ? values.sellingPoints : [""];
  const [reading, setReading] = useState(false);
  const locked = disabled || submitting || readOnly;
  const [expanded, setExpanded] = useState(() => PRODUCT_CARD_OPTIONAL_FIELDS.some(key => !!fields[key].trim()));
  // Keep individual issue paths for the selling-point rows. The API summary groups them by field.
  const result = productCardFieldsSchema.safeParse(values);
  const failure = !result.success && productCardFieldFailure(result.error.issues);
  const missing = failure && failure.code === "PRODUCT_CARD_REQUIRED_FIELDS_MISSING" ? failure.missingFields : [];
  const reason = missing.length ? `尚缺 ${missing.length} 项必填：${missing.map(key => labels[key]).join("、")}`
    : failure && failure.message;
  const serverErrors = error instanceof ApiHttpError ? error.details?.fieldErrors as Record<string, string> | undefined : undefined;
  const fieldError = (key: ProductCardFieldKey) => (failure && failure.fieldErrors[key]) || serverErrors?.[key];
  useEffect(() => {
    if (serverErrors && PRODUCT_CARD_OPTIONAL_FIELDS.some(key => serverErrors[key])) setExpanded(true);
  }, [serverErrors]);

  function changed() {
    onFieldsChange?.(form.getValues());
  }
  function updatePoints(next: string[]) {
    form.setValue("sellingPoints", next);
    changed();
  }

  function textField(key: Exclude<ProductCardFieldKey, "sellingPoints">) {
    const id = idPrefix + "-" + key;
    const message = fieldError(key);
    const props = {
      ...form.register(key, { onChange: changed }), id, disabled: locked, placeholder: hints[key],
      "aria-invalid": !!message, "aria-describedby": message ? id + "-error" : undefined,
      "aria-required": !!limits[key].min,
    };
    return <div key={key} className="group grid min-w-0 gap-1.5">
      <div className="flex items-center gap-2">
        <Label htmlFor={id}>{labels[key]}</Label>
        {key === "packageContents" && !readOnly && <Button type="button" size="sm" variant="secondary" disabled={locked}
          onClick={() => { form.setValue(key, PRODUCT_CARD_NO_EXTRA_ACCESSORIES_TEXT); changed(); }}>填入无额外配件</Button>}
        <Counter name={key} value={values[key]} max={limits[key].max} />
      </div>
      {key === "name" ? <Input {...props} className={inputStyle} /> :
        <Textarea {...props} rows={2} className={cn(inputStyle, "min-h-14 resize-y")} />}
      <ErrorText id={id} message={message} />
    </div>;
  }

  function sellingPoints() {
    return <section className="grid min-w-0 gap-2" key="sellingPoints" aria-label="核心卖点">
      <div className="flex items-center justify-between">
        <strong>核心卖点</strong>
        {!readOnly && <Button type="button" size="sm" variant="outline" disabled={locked || points.length >= limits.sellingPoints.maxItems}
          onClick={() => updatePoints([...points, ""])}><Plus />添加卖点</Button>}
      </div>
      {points.map((point, index) => {
        const id = idPrefix + "-point-" + index;
        const issue = result.error?.issues.find(item => item.path[0] === "sellingPoints" && item.path[1] === index);
        const message = issue?.message ?? serverErrors?.["sellingPoints." + index] ??
          (index === 0 && !result.error?.issues.some(item => item.path[0] === "sellingPoints" && item.path.length > 1)
            ? fieldError("sellingPoints") : undefined);
        return <div key={index} className="group grid min-w-0 gap-1">
          <div className="flex items-center gap-1">
            <Input id={id} aria-label={`核心卖点 ${index + 1}`} aria-invalid={!!message} aria-describedby={message ? id + "-error" : undefined}
              placeholder={`填写第 ${index + 1} 条核心卖点`} className={cn(inputStyle, "flex-1")} disabled={locked}
              value={point} onChange={event => updatePoints(points.map((value, i) => i === index ? event.target.value : value))} />
            <Counter inline name={"sellingPoints." + index} value={point} max={limits.sellingPoints.itemMax} />
            {!readOnly && <Button type="button" variant="ghost" size="icon" className="shrink-0" disabled={locked}
              aria-label={`删除第 ${index + 1} 条卖点`} onClick={() => updatePoints(points.filter((_, i) => i !== index))}><X /></Button>}
          </div>
          <ErrorText id={id} message={message} />
        </div>;
      })}
    </section>;
  }

  return <form className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 wrap-anywhere" noValidate
    onSubmit={form.handleSubmit(data => { if (!locked && !reading) onSubmit(data); })}>
    <div className="grid min-h-0 grid-cols-1 content-start gap-4 overflow-y-auto p-1 pr-3">
      {topSlot}
      {readOnly && <p className="text-muted-foreground">当前商品信息卡为只读展示，如需修订请前往商品库编辑。</p>}
      <SupplierImages images={supplierImages} change={onSupplierImagesChange} disabled={locked} readOnly={readOnly}
        reading={reading} onReading={setReading} />
      {PRODUCT_CARD_REQUIRED_FIELDS.map(key => key === "sellingPoints" ? sellingPoints() : textField(key))}
      <Button type="button" variant="secondary" className="justify-between" disabled={disabled || submitting}
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        补充扩展信息（选填）<ChevronDown className={expanded ? "rotate-180" : ""} />
      </Button>
      {expanded && PRODUCT_CARD_OPTIONAL_FIELDS.map(textField)}
    </div>
    {!readOnly && <footer className="grid gap-2 border-0 border-t border-solid border-border pt-3">
      {error && <p role="alert" className="text-destructive">{error.message}</p>}
      {reason && <p className="text-xs text-muted-foreground" data-testid="pc-disable-reason"
        data-error-code={failure && failure.code}>{reason}</p>}
      <div className="flex justify-end gap-2">{footerExtra}
        <Button type="submit" disabled={locked || reading || !result.success}>{submitting ? "保存中…" : submitLabel}</Button>
      </div>
    </footer>}
  </form>;
}
