import { pgSchema } from "drizzle-orm/pg-core";

// Declare new tables here only. Existing db/migrations remain authoritative.
export const workbench = pgSchema("suite_workbench");
