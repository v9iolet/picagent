import { productReferences } from "../product-image-role.js";
import sharp from "sharp";
import { cleanVisualQcText, readVisualQcIssues, type VisualQcIssue, type VisualQcSummary } from "@picagent/shared/visual-qc";
import { asRecord } from "../api-response.js";
import type { ImageEditResult, LlmClient, ProductTopology } from "../types.js";

export const MAX_VISUAL_QC_REPAIRS = 1;

function severeCount(issues: VisualQcIssue[]) {
  return issues.filter(issue => issue.severity === "severe").length;
}

export function normalizeVisualQcOutput(raw: unknown) {
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); }
    catch { return null; }
  }
  const data = asRecord(raw);
  if ((data.schemaVersion !== undefined && data.schemaVersion !== "visual-qc-v1") || !Array.isArray(data.issues)) return null;
  const issues = readVisualQcIssues(data.issues);
  if (data.issues.length && !issues.length) {
    return { schemaVersion: "visual-qc-v1", verdict: "skipped", skippedReason: "invalid_issues", issues, repairDirective: "" } as const;
  }
  const repairDirective = typeof data.repairDirective === "string" ? cleanVisualQcText(data.repairDirective, 500) : "";
  return {
    schemaVersion: "visual-qc-v1",
    verdict: severeCount(issues) === 0 ? "pass" : repairDirective ? "repair" : "warning",
    issues, repairDirective,
  } as const;
}

export function buildVisualQcRepairPrompt(basePrompt: string, issues: VisualQcIssue[], repairDirective: string): string {
  const focus = [...new Set(issues.filter(issue => issue.severity === "severe")
    .map(issue => issue.description.trim()).filter(text => text && !repairDirective.includes(text)))];
  return [
    basePrompt, "【拓扑纠偏修正】",
    focus.length ? `对照商品原图修正：${cleanVisualQcText(focus.join("、"), 160)}` : "",
    repairDirective.trim(),
  ].filter(Boolean).join("\n");
}

export async function prepareVisualQcImage(bytes: Buffer, mimeType: string): Promise<ImageEditResult> {
  try {
    const thumbnail = await sharp(bytes).rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 }).toBuffer();
    return { bytes: thumbnail, mimeType: "image/jpeg" };
  } catch {
    return { bytes, mimeType };
  }
}

interface VisualQcInput {
  resolveVision(): Promise<Pick<LlmClient, "model" | "inspectGeneratedImage"> | undefined>;
  referenceImages: (ImageEditResult & { role?: string })[];
  generatedImage: ImageEditResult;
  categoryCode: string | null;
  productTopology?: ProductTopology;
  basePrompt: string;
  redraw(prompt: string): Promise<ImageEditResult>;
}

interface VisualQcResult {
  selected: ImageEditResult;
  visualQc: VisualQcSummary;
  repairedProviderPrompt?: string;
}

export async function runVisualQcWithRepair(input: VisualQcInput): Promise<VisualQcResult> {
  const summary: VisualQcSummary = {
    enabled: true, status: "skipped", attemptsChecked: 0, repaired: false,
    initialIssues: [], finalIssues: [],
  };
  const original = { selected: input.generatedImage, visualQc: summary };
  try {
    const client = await input.resolveVision();
    if (!client?.inspectGeneratedImage) {
      summary.skippedReason = "vision_unavailable";
      return original;
    }
    summary.model = client.model;
    const inspectGeneratedImage = client.inspectGeneratedImage.bind(client);
    const referenceImages = await Promise.all(productReferences(input.referenceImages).map(image => prepareVisualQcImage(image.bytes, image.mimeType)));
    const inspect = async (image: ImageEditResult) => {
      const generatedImage = await prepareVisualQcImage(image.bytes, image.mimeType);
      summary.attemptsChecked++;
      const output = normalizeVisualQcOutput(await inspectGeneratedImage({
        referenceImages, generatedImage, categoryCode: input.categoryCode, productTopology: input.productTopology,
      }));
      if (!output) throw new Error("INVALID_VISUAL_QC_OUTPUT");
      return output;
    };
    const initial = await inspect(input.generatedImage);
    if (initial.verdict === "skipped") {
      summary.skippedReason = initial.skippedReason;
      return original;
    }
    summary.initialIssues = summary.finalIssues = initial.issues;
    if (initial.verdict === "pass") {
      summary.status = "passed";
      return original;
    }
    summary.status = "warning";
    if (initial.verdict === "warning") return original;
    summary.repairDirective = initial.repairDirective;
    // A single redraw, never feed the inspected image back to the image provider.
    const repairedProviderPrompt = buildVisualQcRepairPrompt(input.basePrompt, initial.issues, initial.repairDirective);
    const selected = await input.redraw(repairedProviderPrompt);
    if (!selected?.bytes?.length) throw new Error("INVALID_GENERATED_IMAGE");
    let finalIssues: VisualQcIssue[];
    try {
      const recheck = await inspect(selected);
      if (recheck.verdict === "skipped") {
        summary.skippedReason = recheck.skippedReason;
        return original;
      }
      finalIssues = recheck.issues;
    } catch {
      summary.skippedReason = "recheck_failed";
      return original;
    }
    if (severeCount(finalIssues) >= severeCount(initial.issues)) return original;
    summary.status = severeCount(finalIssues) ? "warning" : "repaired";
    summary.repaired = true;
    summary.finalIssues = finalIssues;
    return { selected, visualQc: summary, repairedProviderPrompt };
  } catch {
    summary.skippedReason = summary.status === "warning" ? "redraw_failed" : "inspection_failed";
    return original;
  }
}
