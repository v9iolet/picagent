import { matchNearestAspectRatio } from "@picagent/shared/model-settings";
import type { ApiSuiteTask, ApiWorkbench } from "../../api/types";

type EditChildEntry = NonNullable<ApiWorkbench["imageEditChildren"]>[number];

const KNOWN_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "16:9", "9:16", "21:9"];

function readOutpaintRatio(child: EditChildEntry): string | null {
  const sources: unknown[] = [child.snapshot?.operations];
  const latestAttempt = child.attempts[child.attempts.length - 1];
  const command = latestAttempt?.command as Record<string, unknown> | undefined;
  if (command?.operations) sources.push(command.operations);
  for (const list of sources) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const op = item as { type?: unknown; payload?: Record<string, unknown> };
      const targetRatio = op.payload?.targetRatio;
      if (op.type === "outpaint" && typeof targetRatio === "string" && targetRatio && targetRatio !== "original") {
        return targetRatio;
      }
    }
  }
  return null;
}

export function resolveEditChildDisplay(
  workbench: Pick<ApiWorkbench, "tasks" | "imageEditChildren">,
  child: EditChildEntry,
): { imageType: ApiSuiteTask["imageType"]; generationParams: Record<string, unknown> } {
  const tasksById = new Map(workbench.tasks.map((task) => [task.id, task]));
  const childrenById = new Map((workbench.imageEditChildren ?? []).map((entry) => [String(entry.task.id ?? ""), entry]));

  let ancestor: ApiSuiteTask | undefined;
  let outpaintRatio: string | null = readOutpaintRatio(child);
  let cursorId = String(child.task.sourceCardId ?? "");
  const visited = new Set<string>([String(child.task.id ?? "")]);

  while (cursorId && !visited.has(cursorId)) {
    visited.add(cursorId);
    const parentTask = tasksById.get(cursorId);
    if (parentTask) {
      ancestor = parentTask;
      break;
    }
    const parentChild = childrenById.get(cursorId);
    if (!parentChild) break;
    if (!outpaintRatio) outpaintRatio = readOutpaintRatio(parentChild);
    cursorId = String(parentChild.task.sourceCardId ?? "");
  }

  const imageType: ApiSuiteTask["imageType"] = ancestor?.imageType ?? "detail";
  const generationParams: Record<string, unknown> = {};
  for (const key of ["ratio", "size", "quality"] as const) {
    const value = ancestor?.generationParams?.[key];
    if (typeof value === "string" || typeof value === "number") {
      generationParams[key] = value;
    }
  }
  if (outpaintRatio) {
    generationParams.ratio = outpaintRatio;
  } else if (!generationParams.ratio) {
    const currentId = String(child.task.currentVersionId ?? "");
    const version = child.versions.find((v) => v.id === currentId) ?? child.versions[0];
    if (version && Number(version.width) > 1 && Number(version.height) > 1) {
      generationParams.ratio = matchNearestAspectRatio(Number(version.width), Number(version.height), KNOWN_RATIOS);
    }
  }

  return { imageType, generationParams };
}
