import { workspacePath } from "./workspace-path.js";
import { runWithOwnerUserId } from "./auth/request-actor.js";
import fs from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import { PostgresTaskRepository } from "./repositories/postgres-task-repository.js";

export async function backfillDefaultAdminWorkspace(pool: Pool, adminUserId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('backfill_default_admin_workspace', 0))");
    await client.query(`
      INSERT INTO suite_workbench.user_model_settings (user_id, state)
      SELECT $1, jsonb_set(state, '{preferences}',
        '{"video":null}'::jsonb || COALESCE(NULLIF(state->'preferences', 'null'::jsonb), '{}'::jsonb))
      FROM suite_workbench.model_settings WHERE singleton
      ON CONFLICT (user_id) DO NOTHING`, [adminUserId]);

    // Preserve historical plans and their referenced IDs when the admin already owns the replay key.
    await client.query(`UPDATE suite_workbench.reverse_plans legacy SET idempotency_key = NULL
      FROM suite_workbench.reverse_plans admin
      WHERE legacy.owner_user_id IS NULL AND admin.owner_user_id = $1
        AND legacy.idempotency_key = admin.idempotency_key`, [adminUserId]);
    // When both rows have the same key, keep the admin's existing record.
    for (const [table, sameKey] of [
      ["reverse_reference_assets", "legacy.object_key = admin.object_key"],
      ["library_resource_deletions", "legacy.resource_id = admin.resource_id"],
      ["idempotency_keys", "legacy.scope = admin.scope AND legacy.key = admin.key"],
      ["image_edit_idempotency", "legacy.idempotency_key = admin.idempotency_key"],
    ]) {
      await client.query(`DELETE FROM suite_workbench.${table} AS legacy USING suite_workbench.${table} AS admin
        WHERE legacy.owner_user_id IS NULL AND admin.owner_user_id = $1 AND ${sameKey}`, [adminUserId]);
    }
    for (const table of [
      "listing_copy_jobs", "suites", "product_cards", "product_onboarding_sessions", "reverse_plans",
      "reverse_reference_assets", "library_resource_deletions", "idempotency_keys", "image_edit_idempotency",
    ]) {
      await client.query(`UPDATE suite_workbench.${table} SET owner_user_id = $1 WHERE owner_user_id IS NULL`, [adminUserId]);
    }
    await client.query(`UPDATE suite_workbench.viral_video_creators SET owner_user_id = $1
      WHERE owner_user_id IS NULL AND source_kind <> 'system_preset'`, [adminUserId]);
    await client.query(`UPDATE suite_workbench.viral_video_hooks SET owner_user_id = $1
      WHERE owner_user_id IS NULL AND NOT is_builtin`, [adminUserId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function runMigrations(pool: Pool, options: {
  recoverStaleAttempts?: boolean;
  listingPending?: (id: string, revision: number) => Promise<boolean>;
} = {}): Promise<void> {
  const directory = workspacePath("db/migrations");
  const files = (await fs.readdir(directory)).filter((file) => /^\d{3}_.+\.sql$/.test(file)).sort();
  for (const file of files) await pool.query(await fs.readFile(path.join(directory, file), "utf8"));
  if (options.recoverStaleAttempts) {
    const interrupt = "UPDATE suite_workbench.listing_copy_jobs SET status='failed', error_code='LISTING_GENERATION_INTERRUPTED', revision=revision+1, updated_at=now() WHERE status='running'";
    if (!options.listingPending) {
      await pool.query(interrupt);
    } else {
      // Give submissions a full day before reconciling orphaned rows (e.g. crash before enqueue).
      const stale = await pool.query<{ id: string; revision: number }>(
        "SELECT id, revision FROM suite_workbench.listing_copy_jobs WHERE status='running' AND updated_at < now() - interval '24 hours'",
      );
      for (const { id, revision } of stale.rows) {
        if (await options.listingPending(id, revision)) continue;
        const result = await pool.query(interrupt + " AND id=$1 AND revision=$2", [id, revision]);
        if (result.rowCount) console.warn("[listing-copy] interrupted orphaned generation", id, revision);
      }
    }
    await pool.query("UPDATE suite_workbench.generation_attempts SET status = 'failed', error_code = 'GENERATION_INTERRUPTED', error_message = '生成服务中断，请重新精修', completed_at = now() WHERE status = 'running'");
    await pool.query("UPDATE suite_workbench.plan_generation_attempts SET status = 'failed', error_code = 'GENERATION_INTERRUPTED', error_message = '计划生成服务中断，请重新生成', completed_at = now() WHERE status = 'running'");
    await pool.query("UPDATE suite_workbench.plan_category_requests SET status = 'failed', error_code = 'GENERATION_INTERRUPTED', error_message = '类别提示词生成服务中断，请重试', completed_at = now() WHERE status = 'running'");
    await pool.query("UPDATE suite_workbench.reverse_attempts SET status = 'failed', error_code = 'GENERATION_INTERRUPTED', error_message = '反推服务中断，请重新反推', completed_at = now() WHERE status = 'running'");
    await pool.query("UPDATE suite_workbench.image_edit_attempts SET status = 'failed', error_code = 'GENERATION_INTERRUPTED', error_message = '图片编辑服务中断，请重试', completed_at = now() WHERE status = 'generating'");
    await pool.query("UPDATE suite_workbench.image_edit_child_tasks SET status = 'failed', error_code = 'GENERATION_INTERRUPTED', error_message = '图片编辑服务中断，请重试', updated_at = now() WHERE status = 'generating'");
    const tasks = new PostgresTaskRepository(pool);
    const interrupted = await pool.query<{ id: string; owner: string | null }>(`SELECT a.id, s.owner_user_id AS owner
      FROM suite_workbench.task_generation_attempts a
      JOIN suite_workbench.task_result_slots slot ON slot.id=a.slot_id
      JOIN suite_workbench.suite_tasks t ON t.id=slot.task_id
      JOIN suite_workbench.suites s ON s.id=t.suite_id
      WHERE a.status='running'`);
    for (const { id, owner } of interrupted.rows) {
      try {
        const closeInterrupted = () => tasks.failAttempt(id, "PIPELINE_INTERRUPTED", "生成服务中断，请手动继续出图", new Date().toISOString());
        await (owner ? runWithOwnerUserId(owner, closeInterrupted) : closeInterrupted());
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "INVALID_TASK_ATTEMPT") throw error;
      }
    }
    await pool.query(`
      WITH resumable AS (
        SELECT id, suite_id FROM suite_workbench.viral_video_versions
        WHERE status = 'running' AND provider_task_id IS NOT NULL AND btrim(provider_task_id) <> ''
          AND COALESCE(submitted_at, created_at) > now() - interval '25 minutes'
      ), interrupted_versions AS (
        UPDATE suite_workbench.viral_video_versions
        SET status = 'failed', error_code = 'GENERATION_INTERRUPTED',
            error_message = '视频生成中断，请重试', completed_at = now()
        WHERE status IN ('pending', 'running') AND id NOT IN (SELECT id FROM resumable)
      )
      UPDATE suite_workbench.suite_pipeline_runs
      SET status = 'failed', error_code = 'PIPELINE_INTERRUPTED',
          error_message = '生成服务中断，请继续流水线', updated_at = now()
      WHERE status = 'running' AND NOT (
        current_phase = 'video_generating' AND suite_id IN (SELECT suite_id FROM resumable)
      )
    `);
  }
}
