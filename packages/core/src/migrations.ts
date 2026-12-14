import { PostgresPipelineRepository } from "./repositories/postgres-pipeline-repository.js";
import { PostgresViralVideoRepository } from "./repositories/postgres-viral-video-repository.js";
import { summarizeViralRun } from "./viral-video/settle.js";
import { defaultReconcileAgeMs, type QueueName } from "./queue/runtime.js";
import { listingGenerationKey } from "./listing-copy-generation.js";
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

type Pending = (name: QueueName, key: string) => Promise<boolean>;

// Only look up expired records. A Redis error must propagate, never count as
// absence. Compare the original revision/status again when writing back.
export async function reconcileQueueJobs(pool: Pool, pending: Pending, maxAgeMs = defaultReconcileAgeMs) {
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0) throw new Error("Invalid queue reconciliation window");
  const cutoff = new Date(Date.now() - maxAgeMs);
  await reconcileViralVideoJobs(pool, pending, cutoff);
  const activeRuns = new Set<string>();
  const runs = await pool.query<{ id: string; suite_id: string; resume_count: number; updated: string }>(
    `SELECT id, suite_id, resume_count, updated_at::text AS updated FROM suite_workbench.suite_pipeline_runs
     WHERE status='running' AND current_phase NOT IN ('viral_scripting','video_generating')`);
  for (const run of runs.rows) {
    if (new Date(run.updated) >= cutoff) {
      activeRuns.add(run.suite_id);
      continue;
    }
    for (const stage of ["suite-plan", "suite-after-base", "suite-categories", "aplus-plan", "aplus-generate", "replica-plan"]) {
      if (await pending("llm-plan", [stage, run.id, run.resume_count].join(":"))) {
        activeRuns.add(run.suite_id);
        break;
      }
    }
  }

  const listings = await pool.query<{ id: string; revision: number }>(
    "SELECT id, revision FROM suite_workbench.listing_copy_jobs WHERE status='running' AND updated_at < $1", [cutoff]);
  for (const { id, revision } of listings.rows) {
    if (await pending("llm-plan", listingGenerationKey(id, revision))) continue;
    await pool.query(`UPDATE suite_workbench.listing_copy_jobs SET status='failed', error_code='LISTING_GENERATION_INTERRUPTED',
      revision=revision+1, updated_at=now() WHERE id=$1 AND revision=$2 AND status='running' AND updated_at < $3`, [id, revision, cutoff]);
  }

  for (const [table, lane, key, message, suite] of [
    ["generation_attempts", "image-gen", "'base-refine:'||id||':'||input_image_id", "生成服务中断，请重新精修", "suite_id"],
    ["plan_generation_attempts", "llm-plan", "'structure-plan:'||id", "计划生成服务中断，请重新生成", "suite_id"],
    ["plan_category_requests", "llm-plan", `'category-prompts:'||CASE WHEN retry_of_request_id IS NULL
      THEN COALESCE(request_summary_json->>'groupId',id::text) ELSE id::text END`, "类别提示词生成服务中断，请重试", "suite_id"],
    ["reverse_attempts", "llm-plan", "'reverse-prompt:'||(SELECT r.plan_id FROM suite_workbench.reverse_references r WHERE r.id=reference_id)", "反推服务中断，请重新反推", "NULL"],
    ["image_edit_attempts", "image-gen", "'image-edit:'||id", "图片编辑服务中断，请重试", "NULL"],
  ] as const) {
    const status = table === "image_edit_attempts" ? "generating" : "running";
    const stale = await pool.query<{ id: string; suite_id: string; key: string }>(
      `SELECT id, ${suite} AS suite_id, ${key} AS key FROM suite_workbench.${table}
       WHERE status=$1 AND created_at < $2`, [status, cutoff]);
    for (const row of stale.rows) {
      if (activeRuns.has(row.suite_id) || await pending(lane, row.key)) continue;
      if (table === "plan_generation_attempts" && (await pending(lane, row.key + ":auto") || await pending(lane, row.key + ":original"))) continue;
      await pool.query(`UPDATE suite_workbench.${table} SET status='failed', error_code='GENERATION_INTERRUPTED',
        error_message=$2, completed_at=now() WHERE id=$1 AND status=$3`, [row.id, message, status]);
      console.warn("[queue] interrupted orphan", table, row.id);
    }
  }
  await pool.query(`UPDATE suite_workbench.image_edit_child_tasks t SET status='failed', error_code='GENERATION_INTERRUPTED',
    error_message='图片编辑服务中断，请重试', updated_at=now() WHERE status='generating' AND updated_at < $1
    AND NOT EXISTS (SELECT 1 FROM suite_workbench.image_edit_attempts a WHERE a.child_task_id=t.id AND a.status='generating')`, [cutoff]);

  const tasks = new PostgresTaskRepository(pool);
  const attempts = await pool.query<{ id: string; owner: string | null; suite_id: string; started_at: Date }>(`
    SELECT a.id, s.owner_user_id AS owner, s.id AS suite_id, a.started_at FROM suite_workbench.task_generation_attempts a
    JOIN suite_workbench.task_result_slots slot ON slot.id=a.slot_id
    JOIN suite_workbench.suite_tasks t ON t.id=slot.task_id
    JOIN suite_workbench.suites s ON s.id=t.suite_id WHERE a.status='running'`);
  for (const row of attempts.rows) {
    if (row.started_at >= cutoff || await pending("image-gen", "task-image:" + row.id)) {
      activeRuns.add(row.suite_id);
      continue;
    }
    await interruptTask(tasks, row.id, row.owner);
  }
  for (const run of runs.rows) {
    if (activeRuns.has(run.suite_id) || new Date(run.updated) >= cutoff) continue;
    const batches = await pool.query<{ id: string }>(
      "SELECT id FROM suite_workbench.task_generation_batches WHERE suite_id=$1", [run.suite_id]);
    if ((await Promise.all(batches.rows.map(b => pending("llm-plan", "image-settle:" + b.id)))).some(Boolean)) continue;
    const result = await pool.query(`UPDATE suite_workbench.suite_pipeline_runs SET status='failed',error_code='PIPELINE_INTERRUPTED',
      error_message='生成服务中断，请继续流水线', updated_at=now() WHERE id=$1 AND status='running' AND updated_at=$2 AND updated_at < $3`,
      [run.id, run.updated, cutoff]);
    if (result.rowCount) console.warn("[queue] interrupted orphaned pipeline", run.id);
  }
}

async function reconcileViralVideoJobs(pool: Pool, pending: Pending, cutoff: Date) {
  const scripts = await pool.query<{ id: string; resume_count: number; updated: string }>(
    `SELECT id, resume_count, updated_at::text AS updated FROM suite_workbench.suite_pipeline_runs
     WHERE status='running' AND current_phase='viral_scripting' AND updated_at < $1`, [cutoff]);
  for (const run of scripts.rows) {
    if (await pending("llm-plan", `viral-script:${run.id}:${run.resume_count}`)) continue;
    await pool.query(`UPDATE suite_workbench.suite_pipeline_runs SET status='failed', error_code='PIPELINE_INTERRUPTED',
      error_message='编剧任务中断，请重试', completed_at=now(), updated_at=now()
      WHERE id=$1 AND status='running' AND current_phase='viral_scripting' AND resume_count=$2 AND updated_at=$3`,
      [run.id, run.resume_count, run.updated]);
  }

  // Claimed submissions require a storage receipt check in resumeInFlightViralVideoTasks.
  const versions = await pool.query<{ id: string; task_id: string; suite_id: string }>(
    `SELECT v.id, v.task_id, v.suite_id FROM suite_workbench.viral_video_versions v
     JOIN suite_workbench.suites s ON s.id=v.suite_id
     WHERE v.status='pending' AND NOT v.submission_claimed AND v.created_at < $1 AND s.deleted_at IS NULL`, [cutoff]);
  const affected = new Set<string>();
  for (const v of versions.rows) {
    if (await pending("video-submit", `viral-submit:${v.task_id}:${v.id}`)) continue;
    const result = await pool.query(`UPDATE suite_workbench.viral_video_versions SET status='failed',
      error_code='GENERATION_INTERRUPTED', error_message='视频提交中断，请重试', completed_at=now()
      WHERE id=$1 AND status='pending' AND NOT submission_claimed AND created_at < $2`, [v.id, cutoff]);
    if (result.rowCount) affected.add(v.suite_id);
  }
  // Also cover a restart between the last version update and batch settlement.
  const unsettled = await pool.query<{ suite_id: string }>(`SELECT suite_id FROM suite_workbench.suite_pipeline_runs r
    WHERE status='running' AND current_phase='video_generating' AND updated_at < $1
    AND NOT EXISTS (SELECT 1 FROM suite_workbench.viral_video_versions v
      WHERE v.suite_id=r.suite_id AND v.status IN ('pending','running'))`, [cutoff]);
  for (const row of unsettled.rows) affected.add(row.suite_id);
  const repo = new PostgresViralVideoRepository(pool);
  const runs = new PostgresPipelineRepository(pool);
  for (const id of affected) await summarizeViralRun(id, repo, runs);
}

async function interruptTask(tasks: PostgresTaskRepository, id: string, owner: string | null) {
  try {
    const close = () => tasks.failAttempt(id, "PIPELINE_INTERRUPTED", "生成服务中断，请手动继续出图", new Date().toISOString());
    await (owner ? runWithOwnerUserId(owner, close) : close());
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "INVALID_TASK_ATTEMPT") throw error;
  }
}

export async function runMigrations(pool: Pool, options: {
  recoverStaleAttempts?: boolean;
  queueMode?: "inline" | "bullmq";
  pending?: Pending;
  maxAgeMs?: number;
  listingPending?: (id: string, revision: number) => Promise<boolean>;
} = {}): Promise<void> {
  const directory = workspacePath("db/migrations");
  const files = (await fs.readdir(directory)).filter((file) => /^\d{3}_.+\.sql$/.test(file)).sort();
  for (const file of files) await pool.query(await fs.readFile(path.join(directory, file), "utf8"));
  if (!options.recoverStaleAttempts) return;
  const persistent = (options.queueMode ?? process.env.QUEUE_MODE) === "bullmq" || !!options.pending;
  if (persistent) {
    if (options.pending) await reconcileQueueJobs(pool, options.pending, options.maxAgeMs);
  } else {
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
    for (const { id, owner } of interrupted.rows) await interruptTask(tasks, id, owner);
  }
  if (persistent) return;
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
