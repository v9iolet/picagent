import { imageEditProductInputs, type ImageSource, type MemoryImageEditorRepository } from "@picagent/core/image-editor";
import type { MemorySuiteRepository } from "@picagent/core/repositories/memory-suite-repository";
import type { MemoryTaskRepository } from "@picagent/core/repositories/memory-task-repository";
import type { MemoryStorage } from "@picagent/core/storage/memory-storage";

export function makeAplusEditorSourceResolver(
  suites: MemorySuiteRepository,
  tasks: MemoryTaskRepository,
  editorTasks: MemoryImageEditorRepository,
  storage: MemoryStorage,
) {
  return async function resolveSource(versionId: string): Promise<ImageSource | null> {
    for (const child of await editorTasks.listChildTasks()) {
      const version = (await editorTasks.listVersions(child.id)).find(({ id }) => id === versionId);
      if (!version) continue;
      const attempt = await editorTasks.getAttempt(version.attemptId);
      if (!attempt) return null;
      const source = await resolveSource(attempt.command.sourceVersionId);
      const object = await storage.get(version.objectKey);
      if (!source || !object) return null;
      return {
        ...source, bytes: object.bytes, mimeType: object.contentType, width: version.width, height: version.height,
        generationPrompt: attempt.command.prompt,
      };
    }
    for (const suite of await suites.listSuites()) {
      for (const task of await tasks.listTasks(suite.id)) {
        if (task.originKind !== "aplus" || !task.sizePreset) continue;
        const { versions } = await tasks.listTaskVersions(task.id);
        const version = versions.find(({ id }) => id === versionId);
        if (!version) continue;
        const object = await storage.get(version.objectKey);
        if (!object) return null;
        return {
          bytes: object.bytes, mimeType: object.contentType, width: version.width, height: version.height,
          productInputs: imageEditProductInputs(version.contextSnapshot.inputImages),
          aplus: { preset: task.sizePreset, resolution: task.generationParams.size === "2K" ? "2K" : "1K" },
        };
      }
    }
    return null;
  };
}
