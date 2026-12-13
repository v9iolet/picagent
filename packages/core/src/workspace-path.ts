import { resolve } from "node:path";

// Both src/ and dist/ are three directories below the workspace root.
export function workspacePath(...parts: string[]) {
  return resolve(import.meta.dirname, "../../..", ...parts);
}
