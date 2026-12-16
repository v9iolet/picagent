import { setTimeout as delay } from "node:timers/promises";
import { modelChannelNetwork } from "./model-channel-network.js";

interface ImageTask {
  id?: unknown;
  status?: unknown;
  outputs?: unknown;
  error?: { code?: unknown } | string;
  code?: unknown;
}

async function readTask(response: Response): Promise<ImageTask> {
  const task: ImageTask | null = await response.json().catch(() => null);
  if (!response.ok) {
    const code = typeof task?.error === "string" ? task.error : task?.error?.code ?? task?.code;
    if (response.status === 429 && code === "too_many_pending_tasks") throw new Error("IMAGE_TOO_MANY_PENDING_TASKS");
    throw new Error("IMAGE_PROVIDER_FAILED");
  }
  if (!task) throw new Error("INVALID_PROVIDER_RESPONSE");
  return task;
}

export async function waitForImageTask(submission: Response, endpoint: URL, apiKey: string, signal: AbortSignal) {
  let task = await readTask(submission);
  const { id } = task;
  if (typeof id !== "string" || !id.trim() || id === "." || id === "..") throw new Error("INVALID_PROVIDER_RESPONSE");
  const url = new URL(encodeURIComponent(id), endpoint);
  while (task.status === "queued" || task.status === "in_progress") {
    await delay(3000, undefined, { signal });
    const response = await modelChannelNetwork.fetch(url, {
      method: "GET", headers: { authorization: `Bearer ${apiKey}` }, redirect: "error", signal,
    });
    task = await readTask(response);
    if (task.id !== undefined && task.id !== id) throw new Error("INVALID_PROVIDER_RESPONSE");
  }
  if (task.status === "failed") throw new Error("IMAGE_PROVIDER_FAILED");
  if (task.status !== "completed" && task.status !== "partial_completed") throw new Error("INVALID_PROVIDER_RESPONSE");
  const { outputs } = task;
  if (!Array.isArray(outputs) || typeof outputs[0] !== "string" || !outputs[0].trim()) throw new Error("INVALID_PROVIDER_RESPONSE");
  return { url: outputs[0], dataCount: outputs.length };
}
