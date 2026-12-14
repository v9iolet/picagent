import { PRODUCT_CARD_FIELD_LABELS, PRODUCT_CARD_REQUIRED_FIELDS, PRODUCT_CARD_OPTIONAL_FIELDS, type ProductCardFields } from "@picagent/shared/product-card";
import { Package } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Badge } from "../shadcn/badge";

export interface ProductCardFactsViewProps {
  name: string;
  revision?: number;
  coverThumbnailUrl?: string | null;
  snapshotMode?: boolean;
  snapshotAt?: string;
  fields: Partial<ProductCardFields>;
}

export function ProductCardThumb({
  src,
  alt,
  className = "",
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState<string>();
  return <span className={cn("grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground", className)}>
    {src && failed !== src ? <img className="size-full object-cover" src={src} alt={alt} loading="lazy" onError={() => setFailed(src)} />
      : <Package size={20} />}
  </span>;
}

export function ProductCardFactsView({ name, revision, coverThumbnailUrl, snapshotAt, snapshotMode, fields }: ProductCardFactsViewProps) {
  return <div className="grid min-w-0 gap-5 leading-relaxed wrap-anywhere">
    <header className="flex items-center gap-3">
      <ProductCardThumb src={coverThumbnailUrl} alt={name} />
      <div className="grid min-w-0 justify-items-start gap-1">
        {revision !== undefined && <Badge variant="secondary">{snapshotMode && "快照 "}v{revision}</Badge>}
        <h4 className="text-base">{name}</h4>
        {snapshotMode && snapshotAt && <small>快照冻结于 {new Date(snapshotAt).toLocaleString()}</small>}
      </div>
    </header>
    {[PRODUCT_CARD_REQUIRED_FIELDS, PRODUCT_CARD_OPTIONAL_FIELDS].map((keys, index) =>
      <section key={index} className="grid gap-3">
        <strong>{index ? "扩展商品事实（3 项选填）" : "核心商品事实（6 项必填）"}</strong>
        <dl className="m-0 grid gap-3">
          {keys.map(key => {
            const value = key === "name" ? name : fields[key];
            return <div key={key} className="grid gap-1">
              <dt className="text-xs text-muted-foreground">{PRODUCT_CARD_FIELD_LABELS[key]}</dt>
              <dd className="m-0 whitespace-pre-wrap">{Array.isArray(value) && value.length ?
                <ol className="m-0 list-decimal pl-5">{value.map((point, i) => <li key={i}>{point}</li>)}</ol>
                : typeof value === "string" && value.trim() || "未填写"}</dd>
            </div>;
          })}
        </dl>
      </section>)}
  </div>;
}
