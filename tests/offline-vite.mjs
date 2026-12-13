import { resolve } from "node:path";
import { createServer as createViteServer, mergeConfig } from "vite";
import { webStyles } from "../apps/web/vite.config.ts";

export function createServer(options) {
  // Some fixtures skip the application config to provide their own API proxy.
  const defaults = {
    root: resolve(import.meta.dirname, "../apps/web"),
    resolve: { alias: { "/tests": import.meta.dirname } },
  };
  const config = options.configFile === false ? mergeConfig(defaults, webStyles()) : defaults;
  return createViteServer(mergeConfig(config, options));
}
