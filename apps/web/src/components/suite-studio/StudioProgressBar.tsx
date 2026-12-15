import { SUITE_CATEGORY_NAMES } from "@picagent/shared/suite-categories";
import type { StudioState } from "./studio";
import { Card } from "../shadcn/card";
export function categoryProgressModel(progress: NonNullable<StudioState["planning"]["categoryProgress"]>) {
  const { total, completed, failed, activeCategories } = progress;
  const names = activeCategories.map(code => SUITE_CATEGORY_NAMES[code] ?? code);
  return {
    percent: Math.round(22 + 16 * completed / Math.max(total, 1)),
    headline: [`已编写 ${completed}/${total} 类提示词`, failed && `${failed} 类失败`,
      names.length && `正在处理：${names.join("、")}`].filter(Boolean).join(" · "),
  };
}

export interface StudioProgressStep {
  key: string;
  index: string;
  label: string;
  state: "done" | "active" | "pending" | "failed";
  alignEnd?: boolean;
}

interface Props {
  headline: string;
  percent: number;
  progressLabel: string;
  stepsLabel?: string;
  steps: StudioProgressStep[];
}

export function StudioProgressBar({ headline, percent, progressLabel, stepsLabel, steps }: Props) {
  const value = Number.isNaN(percent) ? 0 : Math.max(0, Math.min(100, percent));
  return (
    <Card className="gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <strong>{headline}</strong>
        <span className="font-semibold tabular-nums">{value}%</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value}% · ${headline}`}
      >
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${value}%` }} />
      </div>
      <ol className="m-0 flex list-none flex-wrap gap-3 p-0 text-xs" aria-label={stepsLabel}>
        {steps.map((step) => (
          <li key={step.key} className="flex items-center gap-1.5 text-muted-foreground data-[step-state=active]:font-semibold data-[step-state=active]:text-foreground data-[step-state=done]:text-emerald-700 data-[step-state=failed]:text-red-700 data-[end=true]:ml-auto" data-end={step.alignEnd} data-step-state={step.state}>
            <span className="grid size-5 place-items-center rounded-full border border-solid border-current" aria-hidden="true">{step.state === "done" ? "✓" : step.index}</span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
