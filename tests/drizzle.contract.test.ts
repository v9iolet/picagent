import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { sql } from "drizzle-orm";
import { loadPostgresConfig } from "@picagent/core/config";
import { createDrizzle } from "@picagent/core/db/drizzle";

test("Drizzle uses the supplied pool without acquiring a client on construction", async () => {
  const pool = new Pool();
  assert.equal(createDrizzle(pool).$client, pool);
  assert.equal(pool.totalCount, 0);
  await pool.end();
});

test("Drizzle and pg share commits and rollbacks on one released connection", {
  skip: process.env.PG_CONTRACT_TEST !== "1",
}, async t => {
  const pool = new Pool({ ...loadPostgresConfig(), max: 1, connectionTimeoutMillis: 2000 });
  t.after(() => pool.end());
  const db = createDrizzle(pool);
  await pool.query("CREATE TEMP TABLE drizzle_probe (id int)");
  await db.transaction(async tx => {
    await tx.execute(sql`INSERT INTO drizzle_probe VALUES (1)`);
  });
  assert.equal(pool.idleCount, 1);
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`INSERT INTO drizzle_probe VALUES (2)`);
    throw new Error("rollback probe");
  }), /rollback probe/);
  assert.equal(pool.idleCount, 1);
  assert.deepEqual((await pool.query("SELECT * FROM drizzle_probe")).rows, [{ id: 1 }]);
  assert.equal(pool.totalCount, 1);
});
