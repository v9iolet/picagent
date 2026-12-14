import { storeAplusDelivery } from "../aplus/aplus-image.js";
import { dataOf } from "../api-response.js";
import type { DeliveryEditChildLike } from "@picagent/shared/workbench-delivery";
import type { SuiteTask } from "../types.js";
import type { StudioDependencies } from "../app-dependencies.js";

export function createTaskLineage(deps: StudioDependencies) {
  const editor = deps.editor ?? deps.imageEditorApi;
  const listEdits = async () => {
    if (deps.editor) return (await deps.editor.listAllTasks()).map(({ task, versions }) => ({ task: { ...task }, versions }));
    if (!deps.imageEditorApi) return [];
    const response = await deps.imageEditorApi.request("GET", "/api/image-editor/tasks");
    const data = dataOf(response);
    return response.status === 200 && Array.isArray(data) ? data as DeliveryEditChildLike[] : [];
  };

  const loadSuiteImageEditChildren = async (tasks: SuiteTask[]): Promise<DeliveryEditChildLike[]> => {
    const all = await listEdits();
    const allowed = new Set(tasks.map((task) => task.id));
    let changed = true;
    while (changed) {
      changed = false;
      for (const child of all) {
        const taskId = typeof child.task?.id === "string" ? child.task.id : "";
        const sourceCardId = typeof child.task?.sourceCardId === "string" ? child.task.sourceCardId : "";
        if (taskId && sourceCardId && allowed.has(sourceCardId) && !allowed.has(taskId)) { allowed.add(taskId); changed = true; }
      }
    }
    return all.filter((child) => typeof child.task?.id === "string" && allowed.has(child.task.id));
  };

  const clearReplicaCardFinalLocks = async (task: SuiteTask) => {
    if (!deps.taskRepository || task.originKind !== "replica") return;
    await deps.taskRepository.clearFinalVersion?.(task.id);
    if (!editor?.clearFinalVersions) return;
    const children = await loadSuiteImageEditChildren([task]);
    const childIds = children
      .map((child) => (typeof child.task?.id === "string" ? child.task.id : ""))
      .filter(Boolean);
    if (childIds.length) {
      await editor.clearFinalVersions(childIds);
    }
  };

  const resolveRootTaskForEditCard = async (sourceCardId: string): Promise<SuiteTask | null> => {
    if (!deps.taskRepository || !sourceCardId) return null;
    const direct = await deps.taskRepository.getTask(sourceCardId);
    if (direct) return direct;
    const data = await listEdits();
    const childById = new Map<string, string>();
    for (const entry of data as DeliveryEditChildLike[]) {
      const id = typeof entry.task?.id === "string" ? entry.task.id : "";
      const parent = typeof entry.task?.sourceCardId === "string" ? entry.task.sourceCardId : "";
      if (id && parent) childById.set(id, parent);
    }
    const visited = new Set<string>();
    let current = sourceCardId;
    while (current && !visited.has(current)) {
      visited.add(current);
      const next = childById.get(current);
      if (!next) break;
      const root = await deps.taskRepository.getTask(next);
      if (root) return root;
      current = next;
    }
    return null;
  };

  editor?.setOnVersionCompleted?.(async (childTask, generated) => {
    const rootTask = await resolveRootTaskForEditCard(childTask.sourceCardId);
    if (rootTask?.originKind === "replica") {
      await clearReplicaCardFinalLocks(rootTask);
    }
    if (rootTask?.originKind === "aplus" && rootTask.sizePreset) {
      return storeAplusDelivery(deps.storage, rootTask.sizePreset, generated, generated.objectKey);
    }
  });
  return { loadSuiteImageEditChildren, clearReplicaCardFinalLocks };
}
