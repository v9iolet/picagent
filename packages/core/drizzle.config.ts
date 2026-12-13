import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/*.ts",
  schemaFilter: ["suite_workbench"],
  out: "./drizzle",
});
