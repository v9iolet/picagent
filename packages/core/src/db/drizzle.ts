import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import * as schema from "./schema/index.js";

// The host owns the pool. Drizzle checks clients out of it for transactions.
export function createDrizzle(pool: Pool) {
  return drizzle(pool, { schema });
}
