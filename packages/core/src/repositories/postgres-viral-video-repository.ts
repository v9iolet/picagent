import { isGuestRequest, workspaceOwnerId } from "../auth/request-actor.js";
import type { CreatorRecord, CreatorQuery } from "../viral-video/creator-record.js";
import { PostgresHookRepository } from "./viral-hook-repository.js";
import { validateBatchImages, type BatchStart, type ScriptTransition, type ViralVideoRepository, type ViralBatch, type ViralProductImage, type ViralTask, type ViralVersion, type ViralFeedSummary } from "./viral-video-repository.js";

// Some worktrees already ran the SVG version of 058. Resolve its bundled URLs on read
// so seed replay can continue to leave every existing row untouched.
const creatorColumns = `id, source_kind AS "sourceKind", name, region_keys AS "regionKeys",
  profile_summary AS "profileSummary", form_snapshot_json AS "formSnapshot", object_key AS "objectKey",
  thumbnail_object_key AS "thumbnailObjectKey",
  CASE WHEN is_builtin AND external_image_url ~ '^/viral-video/creators/portrait-[1-8][.]svg$'
    THEN replace(external_image_url, '.svg', '.webp') ELSE external_image_url END AS "externalImageUrl",
  is_builtin AS "isBuiltin", sort_order AS "sortOrder",
  to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"`;

export class PostgresViralVideoRepository extends PostgresHookRepository implements ViralVideoRepository {

  async listCreators({ scope, market, afterId, afterTime, limit }: CreatorQuery) {
    const system = scope === "system";
    const filter = system
      ? `source_kind='system_preset' AND ($1::text IS NULL OR region_keys ? $1 OR region_keys ? 'global_other')
         AND ($2::uuid IS NULL OR id > $2) ORDER BY id`
      : `source_kind IN ('personal_upload','ai_generated') AND owner_user_id IS NOT DISTINCT FROM $4::uuid AND ($1::timestamptz IS NULL OR (created_at,id) < ($1,$2::uuid))
         ORDER BY created_at DESC, id DESC`;
    const { rows } = await this.pool.query<CreatorRecord>(`SELECT ${creatorColumns} FROM suite_workbench.viral_video_creators
      WHERE deleted_at IS NULL AND ${filter} LIMIT $3`, [system ? market : afterTime, afterId, limit, ...(system ? [] : [workspaceOwnerId()])]);
    return rows;
  }
  async getCreator(id: string) {
    const result = await this.pool.query<CreatorRecord>(`SELECT ${creatorColumns} FROM suite_workbench.viral_video_creators
      WHERE id=$1 AND deleted_at IS NULL AND (source_kind='system_preset' OR ($3 AND owner_user_id IS NOT DISTINCT FROM $2::uuid))`,
      [id, isGuestRequest() ? null : workspaceOwnerId(), !isGuestRequest()]);
    return result.rows[0] ?? null;
  }
  async addCreator(row: CreatorRecord) {
    await this.pool.query(`INSERT INTO suite_workbench.viral_video_creators
      (id,source_kind,name,region_keys,profile_summary,form_snapshot_json,object_key,thumbnail_object_key,external_image_url,created_at,is_builtin,sort_order,owner_user_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [row.id,row.sourceKind,row.name,JSON.stringify(row.regionKeys),
        row.profileSummary,row.formSnapshot,row.objectKey,row.thumbnailObjectKey,row.externalImageUrl,row.createdAt,row.isBuiltin,row.sortOrder,row.sourceKind === "system_preset" ? null : workspaceOwnerId()]);
  }
  async deleteCreator(id: string) {
    const result = await this.pool.query(`UPDATE suite_workbench.viral_video_creators SET deleted_at=now()
      WHERE id=$1 AND deleted_at IS NULL AND (source_kind='system_preset' OR ($3 AND owner_user_id IS NOT DISTINCT FROM $2::uuid))`,
      [id, isGuestRequest() ? null : workspaceOwnerId(), !isGuestRequest()]);
    return result.rowCount === 1;
  }

  async createBatch(batch: ViralBatch, images: ViralProductImage[]) {
    await this.persistBatch(batch, images);
  }
  startBatch(batch: ViralBatch, images: ViralProductImage[], start: BatchStart) {
    return this.persistBatch(batch, images, start);
  }
  private async persistBatch(batch: ViralBatch, images: ViralProductImage[], start?: BatchStart) {
    validateBatchImages(batch, images);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (start) {
        const owner = workspaceOwnerId();
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify([owner, "viral_video.create", start.key])]);
        const { rows: [existing] } = await client.query<{id: string | null}>(`
          SELECT s.id FROM suite_workbench.idempotency_keys k
          LEFT JOIN suite_workbench.suites s ON s.id=k.resource_id AND s.deleted_at IS NULL AND s.owner_user_id IS NOT DISTINCT FROM k.owner_user_id
          WHERE k.scope='viral_video.create' AND k.key=$1 AND k.owner_user_id IS NOT DISTINCT FROM $2::uuid`, [start.key,owner]);
        if (existing?.id) {
          await client.query("COMMIT");
          return existing.id;
        }
        await client.query(`INSERT INTO suite_workbench.suites(id,name,status,origin,created_at,updated_at,owner_user_id) VALUES($1,$2,'draft','viral_video',now(),now(),$3)`, [batch.suiteId,start.name,owner]);
        await client.query(`INSERT INTO suite_workbench.idempotency_keys(scope,key,resource_id,owner_user_id)
          VALUES('viral_video.create',$1,$2,$3)
          ON CONFLICT ((COALESCE(owner_user_id, '00000000-0000-0000-0000-000000000000'::uuid)), scope, key)
          DO UPDATE SET resource_id=excluded.resource_id`, [start.key,batch.suiteId,owner]);
        await client.query(`INSERT INTO suite_workbench.suite_pipeline_runs(id,suite_id,idempotency_key,status,current_phase,config_json)
          VALUES($1,$2,$3,'running','viral_scripting',$4)`, [start.run.id,batch.suiteId,start.key,start.run.config]);
      }
      await client.query(`INSERT INTO suite_workbench.viral_video_batches
        (suite_id,input_snapshot_json,product_card_snapshot_json,hook_snapshot_json,creator_snapshot_json,plan_snapshot_json)
        VALUES ($1,$2,$3,$4,$5,$6)`, [batch.suiteId, batch.inputSnapshot, batch.productCardSnapshot,
        batch.hookSnapshot, batch.creatorSnapshot, batch.planSnapshot]);
      for (const image of images) {
        await client.query(`INSERT INTO suite_workbench.viral_video_product_images
          (id,suite_id,ordinal,filename,mime_type,sha256,width,height,object_key,thumbnail_object_key)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [image.id, image.suiteId, image.ordinal, image.filename, image.mimeType,
          image.sha256, image.width, image.height, image.objectKey, image.thumbnailObjectKey]);
      }
      await client.query("COMMIT");
      return batch.suiteId;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  async getBatch(suiteId: string) {
    const result = await this.pool.query<ViralBatch>(`SELECT suite_id AS "suiteId", input_snapshot_json AS "inputSnapshot",
      product_card_snapshot_json AS "productCardSnapshot", hook_snapshot_json AS "hookSnapshot",
      creator_snapshot_json AS "creatorSnapshot", plan_snapshot_json AS "planSnapshot"
      FROM suite_workbench.viral_video_batches WHERE suite_id=$1`, [suiteId]);
    return result.rows[0] ?? null;
  }
  async listProductImages(suiteId: string) {
    const { rows } = await this.pool.query<ViralProductImage>(`SELECT id, suite_id AS "suiteId", ordinal, filename,
      mime_type AS "mimeType", sha256, width, height, object_key AS "objectKey", thumbnail_object_key AS "thumbnailObjectKey"
      FROM suite_workbench.viral_video_product_images WHERE suite_id=$1 ORDER BY ordinal`, [suiteId]);
    return rows;
  }
  async listTasks(suiteId: string) {
    const { rows } = await this.pool.query<ViralTask & { currentVersionId: string | null }>(`SELECT id, suite_id AS "suiteId", ordinal, title, script_type AS "scriptType",
      storyboard_summary AS "storyboardSummary", post_copy_json AS "postCopy", current_version_id AS "currentVersionId"
      FROM suite_workbench.viral_video_tasks WHERE suite_id=$1 ORDER BY ordinal`, [suiteId]);
    return rows;
  }
  listVersions(taskId: string) {
    return this.readVersions("task_id=$1 ORDER BY version_no", [taskId]);
  }
  private async readVersions(predicate: string, values: string[], includeOwner = false) {
    const { rows } = await this.pool.query<Omit<ViralVersion, "createdAt" | "submittedAt" | "completedAt"> & { createdAt: Date; submittedAt: Date | null; completedAt: Date | null }>(
      `SELECT ${includeOwner ? '(SELECT owner_user_id FROM suite_workbench.suites WHERE id=v.suite_id) AS "ownerUserId",' : ''} id, task_id AS "taskId", suite_id AS "suiteId", version_no AS "versionNo", status,
        video_prompt AS "videoPrompt", prompt_template_snapshot_json AS "promptTemplateSnapshot", input_snapshot_json AS "inputSnapshot",
        rendered_prompt AS "renderedPrompt", provider_task_id AS "providerTaskId", channel_snapshot_json AS "channelSnapshot", model_id AS "modelId",
        video_object_key AS "videoObjectKey", poster_object_key AS "posterObjectKey", mime_type AS "mimeType", byte_size::float8 AS "byteSize",
        duration_seconds AS "durationSeconds", aspect_ratio AS "aspectRatio", resolution, error_code AS "errorCode", error_message AS "errorMessage",
        created_at AS "createdAt", submitted_at AS "submittedAt", completed_at AS "completedAt"
       FROM suite_workbench.viral_video_versions v WHERE ${predicate}`, values);
    return rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), submittedAt: row.submittedAt?.toISOString() ?? null, completedAt: row.completedAt?.toISOString() ?? null }));
  }
  async addTask(task: ViralTask, db: Pick<typeof this.pool, "query"> = this.pool) {
    await db.query(`INSERT INTO suite_workbench.viral_video_tasks
      (id,suite_id,ordinal,title,script_type,storyboard_summary,post_copy_json)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [task.id, task.suiteId, task.ordinal, task.title, task.scriptType, task.storyboardSummary, task.postCopy]);
  }
  async addVersion(version: ViralVersion, db: Pick<typeof this.pool, "query"> = this.pool) {
    await db.query(`INSERT INTO suite_workbench.viral_video_versions
      (id,task_id,suite_id,version_no,status,video_prompt,prompt_template_snapshot_json,input_snapshot_json,
       poster_object_key,video_object_key,provider_task_id,rendered_prompt,channel_snapshot_json,model_id,mime_type,byte_size,
       duration_seconds,aspect_ratio,resolution,error_code,error_message,submitted_at,completed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [version.id, version.taskId, version.suiteId, version.versionNo, version.status, version.videoPrompt, version.promptTemplateSnapshot, version.inputSnapshot,
        version.posterObjectKey, version.videoObjectKey, version.providerTaskId, version.renderedPrompt, version.channelSnapshot, version.modelId, version.mimeType, version.byteSize,
        version.durationSeconds, version.aspectRatio, version.resolution, version.errorCode, version.errorMessage, version.submittedAt, version.completedAt]);
  }
  async savePlan(suiteId: string, plan: Record<string, unknown>, cards: { task: ViralTask; version: ViralVersion }[], transition: ScriptTransition) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(`UPDATE suite_workbench.viral_video_batches SET plan_snapshot_json=$2
        WHERE suite_id=$1 AND plan_snapshot_json IS NULL`, [suiteId, plan]);
      if (result.rowCount) {
        for (const { task, version } of cards) {
          await this.addTask(task, client);
          await this.addVersion(version, client);
        }
        const { run, title } = transition;
        if (title) await client.query(`UPDATE suite_workbench.suites SET name=$2,updated_at=now()
          WHERE id=$1 AND name=$3 AND deleted_at IS NULL`, [suiteId, title, run.config.initialName]);
        const advanced = await client.query(`UPDATE suite_workbench.suite_pipeline_runs
          SET current_phase='video_generating',task_ids_json=$2,updated_at=now()
          WHERE id=$1 AND status='running' AND current_phase='viral_scripting' AND resume_count=$3`,
          [run.id, JSON.stringify(cards.map(card => card.task.id)), run.resumeCount ?? 0]);
        if (!advanced.rowCount) throw new Error("视频编剧阶段已结束");
      }
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  beginNextVersion(v: ViralVersion) {
    return this.startVersion(v, "new");
  }
  reopenVersionForSync(v: ViralVersion, _runs: BatchStart["pipelines"]) {
    return this.startVersion(v, "sync");
  }
  private async startVersion(v: ViralVersion, action: "new" | "sync") {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM suite_workbench.viral_video_tasks WHERE id=$1 FOR UPDATE", [v.taskId]);
      const check = await client.query(`SELECT 1 FROM suite_workbench.viral_video_versions WHERE task_id=$1
        HAVING max(version_no)=$2 AND NOT bool_or(status IN ('pending','running'))`, [v.taskId, action === "sync" ? v.versionNo : v.versionNo - 1]);
      if (!check.rowCount) { await client.query("ROLLBACK"); return false; }
      if (action === "sync") {
        const reopened = await client.query(`UPDATE suite_workbench.viral_video_versions SET status='running',
          submitted_at=$3,poll_job_key=NULL,completed_at=NULL,error_code=NULL,error_message=NULL
          WHERE id=$1 AND task_id=$2 AND status='failed' AND btrim(provider_task_id)<>'' AND provider_task_id ~ '[^[:space:]]'
            AND suite_id=$4 AND version_no=$5`, [v.id, v.taskId, v.submittedAt, v.suiteId, v.versionNo]);
        if (reopened.rowCount !== 1) { await client.query("ROLLBACK"); return false; }
      } else {
        await this.addVersion(v, client);
      }
      const resumed = await client.query(`UPDATE suite_workbench.suite_pipeline_runs SET status='running',current_phase='video_generating',
        completed_at=NULL,error_code=NULL,error_message=NULL,resume_count=resume_count+1,updated_at=now()
        WHERE id=(SELECT id FROM suite_workbench.suite_pipeline_runs WHERE suite_id=$1 ORDER BY created_at DESC LIMIT 1)`, [v.suiteId]);
      if (resumed.rowCount !== 1) throw new Error("PIPELINE_NOT_FOUND");
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  async claimSubmission(id: string, claimed: boolean) {
    const result = await this.pool.query(`UPDATE suite_workbench.viral_video_versions
      SET submission_claimed=$2 WHERE id=$1 AND status='pending' AND submission_claimed<>$2`, [id, claimed]);
    return result.rowCount === 1;
  }
  async pollKey(id: string): Promise<string | null> {
    const result = await this.pool.query("SELECT poll_job_key FROM suite_workbench.viral_video_versions WHERE id=$1", [id]);
    return result.rows[0]?.poll_job_key ?? null;
  }
  async changePollKey(id: string, previous: string | null, next: string) {
    const result = await this.pool.query(`UPDATE suite_workbench.viral_video_versions SET poll_job_key=$3
      WHERE id=$1 AND status='running' AND poll_job_key IS NOT DISTINCT FROM $2`, [id, previous, next]);
    return result.rowCount === 1;
  }
  async markSubmitted(v: ViralVersion) {
    await this.pool.query(`UPDATE suite_workbench.viral_video_versions SET status='running',provider_task_id=$2,
      rendered_prompt=$3,channel_snapshot_json=$4,model_id=$5,submitted_at=$6 WHERE id=$1 AND status='pending'`,
      [v.id,v.providerTaskId,v.renderedPrompt,v.channelSnapshot,v.modelId,v.submittedAt]);
  }
  async finishVersion(v: ViralVersion, expected?: ViralVersion["status"]) {
    await this.pool.query(`WITH finished AS (
      UPDATE suite_workbench.viral_video_versions SET status=$2,video_object_key=$3,mime_type=$4,byte_size=$5,
        completed_at=$6,error_code=$7,error_message=$8 WHERE id=$1 AND status IN ('pending','running')
        AND ($9::text IS NULL OR status=$9) RETURNING id,task_id,status
      ) UPDATE suite_workbench.viral_video_tasks t SET current_version_id=f.id FROM finished f
        WHERE t.id=f.task_id AND f.status='completed'`,
      [v.id,v.status,v.videoObjectKey,v.mimeType,v.byteSize,v.completedAt,v.errorCode,v.errorMessage,expected]);
  }
  async setCurrentVersion(taskId: string, versionId: string) {
    const result = await this.pool.query(`UPDATE suite_workbench.viral_video_tasks t SET current_version_id=v.id
      FROM suite_workbench.viral_video_versions v WHERE t.id=$1 AND v.id=$2 AND v.task_id=t.id AND v.status='completed'`, [taskId,versionId]);
    return result.rowCount === 1;
  }
  listInFlightVersions(_suites?: BatchStart["suites"], includeClaimed = false) {
    return this.readVersions(`((status='running' AND btrim(provider_task_id)<>'')
      ${includeClaimed ? "OR (status='pending' AND submission_claimed)" : ""}) AND suite_id IN
      (SELECT id FROM suite_workbench.suites WHERE origin='viral_video' AND deleted_at IS NULL)`, [], true);
  }
  async getFeedSummary(suiteId: string) {
    const result = await this.pool.query<ViralFeedSummary>(`WITH completed AS (
        SELECT v.task_id,v.poster_object_key,v.version_no,t.ordinal FROM suite_workbench.viral_video_versions v
        JOIN suite_workbench.viral_video_tasks t ON t.id=v.task_id WHERE v.suite_id=$1 AND v.status='completed'
      ) SELECT ARRAY(SELECT title FROM suite_workbench.viral_video_tasks WHERE suite_id=$1 ORDER BY ordinal) AS titles,
        (SELECT count(DISTINCT task_id)::int FROM completed) AS "completedCount",
        COALESCE((SELECT thumbnail_object_key FROM suite_workbench.viral_video_product_images WHERE suite_id=$1 ORDER BY ordinal LIMIT 1),
          (SELECT poster_object_key FROM completed WHERE poster_object_key IS NOT NULL ORDER BY ordinal,version_no LIMIT 1)) AS "coverKey"`, [suiteId]);
    return result.rows[0];
  }
}
