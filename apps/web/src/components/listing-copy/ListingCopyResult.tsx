import { listingVersionSchema } from "@picagent/shared/creation-schemas";
import { useZodForm } from "../../lib/form";
import { Badge } from "../shadcn/badge";
import { Button } from "../shadcn/button";
import { Card } from "../shadcn/card";
import { Input } from "../shadcn/input";
import { Textarea } from "../shadcn/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../shadcn/tabs";
import { useId, useState } from "react";
import { listingFieldCounts, listingFieldEnabled, type ListingCount, type ListingRules } from "@picagent/shared/listing-config";
import { type ApiListingContent, type ApiListingJob, type ApiListingSummary } from "../../api/client";
import { Icon, ModelSettingsMessage } from "../../pages/shared";

export const listingStatuses: Record<ApiListingSummary["status"], string> = {
  draft: "文案草稿",
  running: "正在生成文案…",
  succeeded: "文案生成成功",
  failed: "文案生成失败",
};

export function listingMessage(error: unknown) {
  const code = error instanceof Error ? error.message : String(error);
  const hints: Record<string, string> = {
    LISTING_TITLE_TOO_LONG: "标题超过平台字数上限。",
    LISTING_TOO_MANY_BULLETS: "卖点条数超过平台上限。",
    LISTING_FORBIDDEN_WORD: "文案含有平台禁用词。",
    LISTING_INVALID_CONTENT: "文案格式不符合平台要求。",
    LISTING_RULES_NOT_CONFIGURED: "此平台尚未配置上架文案规则。",
    LISTING_TEMPLATE_NOT_PUBLISHED: "上架文案模板尚未发布。",
    LLM_NOT_CONFIGURED: "尚未配置默认文本模型。",
    LISTING_GENERATION_FAILED: "文案生成未完成，请重试。",
    INPUT_IMAGES_REQUIRED: "至少需要一张商品图。",
    INPUT_IMAGE_LIMIT: "最多可上传 6 张商品图。",
    INPUT_OBJECT_NOT_FOUND: "商品图已不可用，请重新选择图片。",
    LISTING_JOB_NOT_FOUND: "找不到此文案任务。",
    LISTING_JOB_RUNNING: "文案正在生成，请等待完成。",
    LISTING_JOB_CHANGED: "文案已在其他页面更新，请刷新后重试。",
  };
  return hints[code] ?? code;
}

const countUnits: Record<ListingCount["unit"], string> = { characters: "字符", bytes: "字节", items: "条" };

function CopyField({ label, value, rows, readOnly, update, notify, counts, itemLimit }: {
  label: string;
  value: string;
  rows?: number;
  readOnly: boolean;
  update: (value: string) => void;
  notify: (text: string) => void;
  counts: ListingCount[];
  itemLimit?: number;
}) {
  const id = useId();
  const countId = counts.length || itemLimit !== undefined ? `${id}-counts` : undefined;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      notify(`已复制${label}`);
    } catch {
      notify("无法访问剪贴板，请选中文案后手动复制。");
    }
  };
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-1 font-medium">
        <label htmlFor={id}>{label}</label>
        <Button type="button" size="sm" variant="ghost" aria-label={`复制${label}`} title={`复制${label}`} disabled={!value.trim()} onClick={() => void copy()}>
          <Icon name="copy" />
        </Button>
        {countId && <div id={countId} className="ml-auto flex flex-wrap justify-end gap-1 text-xs text-muted-foreground">
          {counts.map(({ actual, limit, unit, itemIndex }) => (
            <Badge key={itemIndex ?? unit} variant="secondary" className="data-[over-limit=true]:bg-[#ffeca9] data-[over-limit=true]:text-amber-950" data-over-limit={actual > limit}>
              {itemIndex !== undefined && `第 ${itemIndex + 1} 条 `}{actual} / {limit} {countUnits[unit]}
            </Badge>
          ))}
          {itemLimit !== undefined && <span>每条 ≤ {itemLimit} 字符</span>}
        </div>}
      </div>
      {rows ? <Textarea className="min-h-0 resize-y" id={id} aria-describedby={countId} rows={rows} value={value} readOnly={readOnly} onChange={(e) => update(e.target.value)} />
        : <Input id={id} aria-describedby={countId} value={value} readOnly={readOnly} onChange={(e) => update(e.target.value)} />}
    </div>
  );
}

const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

type TextField = "title" | "description" | "itemHighlights" | "seoTitle" | "seoDescription" | "subtitle";
type ListField = "bulletPoints" | "searchTerms" | "tags" | "hashtags" | "missingFacts";

function VersionEditor({ content, editable, domestic, rules, save }: {
  content: ApiListingContent;
  editable: boolean;
  domestic: boolean;
  rules?: ListingRules;
  save: (content: Partial<ApiListingContent>) => void;
}) {
  const [notice, setNotice] = useState("");
  const text = (field: TextField, label: string, rows?: number) => ({
    field, label, rows, original: content[field] ?? "", parse: (value: string) => value,
  });
  const list = (field: ListField, label: string, rows: number) => ({
    field, label, rows, original: content[field]?.join("\n") ?? "", parse: lines,
  });
  const fields = [
    { ...text("title", "标题"), enabled: true },
    { ...text("itemHighlights", "商品亮点 (Item Highlights)", 2), enabled: listingFieldEnabled("itemHighlights", rules) },
    { ...text("subtitle", "促销副标题"), enabled: listingFieldEnabled("subtitle", rules) },
    { ...list("bulletPoints", domestic ? "卖点短句" : "五点描述", 4), enabled: true },
    { ...text("description", "商品描述", 4), enabled: true },
    { ...list("searchTerms", "后台搜索词", 2), enabled: listingFieldEnabled("searchTerms", rules) },
    { ...list("tags", "商品标签 (Tags)", 3), enabled: listingFieldEnabled("tags", rules) },
    { ...text("seoTitle", "SEO Meta Title"), enabled: listingFieldEnabled("seoTitle", rules) },
    { ...text("seoDescription", "SEO Meta Description", 3), enabled: listingFieldEnabled("seoDescription", rules) },
    { ...list("hashtags", "话题标签 (#Tag)", 3), enabled: listingFieldEnabled("hashtags", rules) },
    { ...list("missingFacts", "待补充事实", 2), enabled: false },
  ];
  // Preserve newline-separated text while typing. Only submit changed, enabled fields.
  const schema = listingVersionSchema.transform(({ content: values }) => {
    const patch: Partial<ApiListingContent> = {};
    for (const { field, enabled, original, parse } of fields) {
      const value = values[field];
      if (enabled && typeof value === "string" && value !== original) {
        Object.assign(patch, { [field]: parse(value) });
      }
    }
    return patch;
  });
  const form = useZodForm(schema, { defaultValues: { content: {} } });
  const edits = form.watch("content");
  const patch = schema.parse({ content: edits });
  const counts = listingFieldCounts({ ...content, ...patch }, rules);
  return (
    <form className="grid gap-3" onSubmit={form.handleSubmit(changes => { if (editable && Object.keys(changes).length) save(changes); })}>
      {fields.filter(({ enabled, original }) => enabled || original).map(({ field, label, rows, enabled, original }) => (
        <CopyField key={field} label={label} rows={rows} readOnly={!editable || !enabled} notify={setNotice}
          value={enabled && typeof edits[field] === "string" ? edits[field] : original}
          update={value => form.setValue(`content.${field}`, value)}
          counts={counts.filter(count => count.field === field)}
          itemLimit={field === "tags" && enabled ? rules?.tagMaxLength : undefined} />
      ))}
      <div className="flex items-center gap-2">
        {editable && <Button type="submit" disabled={!Object.keys(patch).length}>保存为新版本</Button>}
        <span role="status" className="text-sm text-muted-foreground">{notice}</span>
      </div>
    </form>
  );
}

export function ListingCopyResult({ job, blocked, domestic, rules, save, regenerate }: {
  job: ApiListingJob;
  blocked: boolean;
  domestic: boolean;
  rules?: ListingRules;
  save: (content: Partial<ApiListingContent>) => void;
  regenerate: () => void;
}) {
  const [selected, setSelected] = useState<string>();
  const latest = job.versions[job.versions.length - 1];
  const version = job.versions.find((v) => v.id === selected) ?? latest;
  const canWrite = !blocked && job.status !== "running";
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex items-center justify-between">
        <Badge role="status" variant={job.status === "failed" ? "destructive" : job.status === "succeeded" ? "success" : "secondary"} data-status={job.status}>{listingStatuses[job.status]}</Badge>
        {job.status !== "draft" && <Button variant="outline" disabled={!canWrite || !job.inputImages.length}
          onClick={() => { setSelected(undefined); regenerate(); }}>重新生成</Button>}
      </div>
      {job.status === "failed" && <p role="alert" className="text-destructive">
        <ModelSettingsMessage code={job.errorCode ?? undefined} message={listingMessage(job.errorCode ?? "LISTING_GENERATION_FAILED")} />
      </p>}
      {version && <Tabs value={version.id} onValueChange={id => setSelected(id === latest.id ? undefined : id)}>
        <TabsList aria-label="版本历史" className="max-w-full flex-wrap gap-1">
          {[...job.versions].reverse().map(v => (
            <TabsTrigger key={v.id} value={v.id} className="grid cursor-pointer gap-1 text-foreground">
              <span>版本 {v.versionNumber}{v.id === latest.id ? " · 最新" : ""}</span>
              <time className="text-xs text-muted-foreground" dateTime={v.createdAt}>{new Date(v.createdAt).toLocaleString()}</time>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent key={version.id} value={version.id}>
          <Card className="grid-cols-1 px-4">
            <VersionEditor content={version.content} domestic={domestic} rules={rules} editable={canWrite && version.id === latest.id} save={save} />
          </Card>
        </TabsContent>
      </Tabs>}
    </div>
  );
}
