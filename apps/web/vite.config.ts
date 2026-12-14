import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export function webStyles() {
  return {
    plugins: [tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  };
}

const web = webStyles();
export default defineConfig({
  ...web,
  plugins: [react(), ...web.plugins],
  server: { proxy: { "/api": process.env.VITE_API_PROXY_TARGET ?? "http://127.0.0.1:3001" } },
});
