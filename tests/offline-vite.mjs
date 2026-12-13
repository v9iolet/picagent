import { resolve } from "node:path";
import { createServer as createViteServer } from "vite";

export function createServer(options) {
  return createViteServer({
    root: resolve(import.meta.dirname, "../apps/web"),
    // Two standalone component harnesses are served outside the application.
    resolve: { alias: { "/tests": import.meta.dirname } },
    ...options,
  });
}
