import type { CSSProperties } from "react";
import { Badge } from "../../components/shadcn/badge";

export function resolveVideoDuration(values: readonly number[], draftSeconds: number) {
  const durations = [...new Set(values)].sort((a, b) => a - b);
  const last = durations.length - 1;
  if (durations.length < 2) {
    return { durations, durationSeconds: durations[0], index: last, anchors: [] };
  }
  const durationSeconds = durations.includes(draftSeconds)
    ? draftSeconds
    : [...durations].sort((a, b) => Math.abs(a - 10) - Math.abs(b - 10))[0];
  const anchors = durations.length <= 5
    ? durations.map((_, index) => index)
    : [0, Math.round(last / 3), Math.round(2 * last / 3), last];
  return { durations, durationSeconds, index: durations.indexOf(durationSeconds), anchors };
}

export function DurationSlider({ selection, onChange }: {
  selection: ReturnType<typeof resolveVideoDuration>;
  onChange(seconds: number): void;
}) {
  const { durations, durationSeconds, index, anchors } = selection;
  const last = durations.length - 1;
  return (
    <div className="grid min-w-0 gap-1 tabular-nums">
      <div className="flex items-center justify-between">
        <h2>视频时长</h2>
        {durations.length > 1 && <Badge className="min-w-10 justify-center font-semibold">{durationSeconds}s</Badge>}
      </div>
      {durations.length === 0 ? (
        <small>暂无可用时长</small>
      ) : durations.length === 1 ? (
        <span>{durationSeconds}s</span>
      ) : (
        <div>
          <input
            type="range"
            className="video-duration-slider block h-6 w-full cursor-pointer appearance-none rounded-md bg-transparent disabled:cursor-not-allowed disabled:opacity-50"
            min={0}
            max={last}
            step={1}
            value={index}
            aria-label="视频时长"
            aria-valuemin={durations[0]}
            aria-valuemax={durations[last]}
            aria-valuenow={durationSeconds}
            aria-valuetext={`${durationSeconds}s`}
            style={{ "--progress": index / last } as CSSProperties}
            onChange={event => onChange(durations[event.currentTarget.valueAsNumber])}
          />
          <div className="relative mx-2 h-6">
            {anchors.map(anchor => (
              <button
                type="button"
                key={anchor}
                className="absolute h-6 min-w-8 -translate-x-1/2 rounded-sm text-xs whitespace-nowrap text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground aria-pressed:font-semibold aria-pressed:text-foreground"
                style={{ left: `${100 * anchor / last}%` }}
                aria-pressed={index === anchor}
                onClick={() => onChange(durations[anchor])}
              >
                {durations[anchor]}s
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
