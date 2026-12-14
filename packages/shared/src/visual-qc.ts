import { z } from "zod";

// PostgreSQL JSONB rejects null characters and isolated UTF-16 surrogates.
export function cleanVisualQcText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength).replace(/[\u0000\uD800-\uDFFF]/gu, "").trim();
}

const statusSchema = z.enum(["passed", "repaired", "warning", "skipped"]);
const issueSchema = z.object({
  kind: z.enum([
    "extra_cable", "broken_cable", "wrong_port", "grafted_part",
    "surface_mix", "product_deformation", "garbled_text",
  ]),
  severity: z.enum(["minor", "severe"]),
  description: z.string().transform(value => cleanVisualQcText(value, 200)).pipe(z.string().min(1)),
});

export type VisualQcStatus = z.infer<typeof statusSchema>;
export type VisualQcIssue = z.infer<typeof issueSchema>;
export type VisualQcIssueKind = VisualQcIssue["kind"];

export interface VisualQcSummary {
  enabled: boolean;
  status: VisualQcStatus;
  attemptsChecked: number;
  repaired: boolean;
  initialIssues: VisualQcIssue[];
  finalIssues: VisualQcIssue[];
  repairDirective?: string | null;
  skippedReason?: string | null;
  model?: string | null;
}

export function readVisualQcIssues(raw: unknown): VisualQcIssue[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(item => {
    const issue = issueSchema.safeParse(item);
    return issue.success ? [issue.data] : [];
  });
}

const summarySchema = z.object({
  enabled: z.boolean().catch(true),
  status: statusSchema,
  attemptsChecked: z.number().int().nonnegative().catch(0),
  repaired: z.boolean().optional().catch(undefined),
  initialIssues: z.unknown().optional().transform(readVisualQcIssues),
  finalIssues: z.unknown().optional().transform(readVisualQcIssues),
  repairDirective: z.string().nullish().catch(null),
  skippedReason: z.string().nullish().catch(null),
  model: z.string().nullish().catch(null),
});

export function readVisualQcSummary(raw: unknown): VisualQcSummary | null {
  const result = summarySchema.safeParse(raw);
  if (!result.success) return null;
  const summary = result.data;
  return { ...summary, repaired: summary.repaired ?? summary.status === "repaired" };
}
