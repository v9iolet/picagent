import type { CreatorRecord, CreatorQuery } from "../viral-video/creator-record.js";
import { PostgresHookRepository } from "./viral-hook-repository.js";
import { validateBatchImages, type ViralVideoRepository, type ViralBatch, type ViralProductImage, type ViralTask, type ViralVersion, type ViralFeedSummary } from "./viral-video-repository.js";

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
      : `source_kind IN ('personal_upload','ai_generated') AND ($1::timestamptz IS NULL OR (created_at,id) < ($1,$2::uuid))
         ORDER BY created_at DESC, id DESC`;
    const { rows } = await this.pool.query<CreatorRecord>(`SELECT ${creatorColumns} FROM suite_workbench.viral_video_creators
      WHERE deleted_at IS NULL AND ${filter} LIMIT $3`, [system ? market : afterTime, afterId, limit]);
    return rows;
  }
  async getCreator(id: string) {
    const result = await this.pool.query<CreatorRecord>(`SELECT ${creatorColumns} FROM suite_workbench.viral_video_creators
      WHERE id=$1 AND deleted_at IS NULL`, [id]);
    return result.rows[0] ?? null;
  }
  async addCreator(row: CreatorRecord) {
    await this.pool.query(`INSERT INTO suite_workbench.viral_video_creators
      (id,source_kind,name,region_keys,profile_summary,form_snapshot_json,object_key,thumbnail_object_key,external_image_url,created_at,is_builtin,sort_order)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [row.id,row.sourceKind,row.name,JSON.stringify(row.regionKeys),
        row.profileSummary,row.formSnapshot,row.objectKey,row.thumbnailObjectKey,row.externalImageUrl,row.createdAt,row.isBuiltin,row.sortOrder]);
  }
  async deleteCreator(id: string) {
    const result = await this.pool.query(`UPDATE suite_workbench.viral_video_creators SET deleted_at=now()
      WHERE id=$1 AND deleted_at IS NULL`, [id]);
    return result.rowCount === 1;
  }

  async createBatch(batch: ViralBatch, images: ViralProductImage[]) {
    validateBatchImages(batch, images);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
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
  async listVersions(taskId: string) {
    const { rows } = await this.pool.query<Omit<ViralVersion, "submittedAt" | "completedAt"> & { submittedAt: Date | null; completedAt: Date | null }>(
      `SELECT id, task_id AS "taskId", suite_id AS "suiteId", version_no AS "versionNo", status,
        video_prompt AS "videoPrompt", prompt_template_snapshot_json AS "promptTemplateSnapshot", input_snapshot_json AS "inputSnapshot",
        rendered_prompt AS "renderedPrompt", provider_task_id AS "providerTaskId", channel_snapshot_json AS "channelSnapshot", model_id AS "modelId",
        video_object_key AS "videoObjectKey", poster_object_key AS "posterObjectKey", mime_type AS "mimeType", byte_size::float8 AS "byteSize",
        duration_seconds AS "durationSeconds", aspect_ratio AS "aspectRatio", resolution, error_code AS "errorCode", error_message AS "errorMessage",
        submitted_at AS "submittedAt", completed_at AS "completedAt"
       FROM suite_workbench.viral_video_versions WHERE task_id=$1 ORDER BY version_no`, [taskId]);
    return rows.map(row => ({ ...row, submittedAt: row.submittedAt?.toISOString() ?? null, completedAt: row.completedAt?.toISOString() ?? null }));
  }
  async addTask(task: ViralTask) {
    await this.pool.query(`INSERT INTO suite_workbench.viral_video_tasks
      (id,suite_id,ordinal,title,script_type,storyboard_summary,post_copy_json)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [task.id, task.suiteId, task.ordinal, task.title, task.scriptType, task.storyboardSummary, task.postCopy]);
  }
  async addVersion(version: ViralVersion) {
    await this.pool.query(`INSERT INTO suite_workbench.viral_video_versions
      (id,task_id,suite_id,version_no,status,video_prompt,prompt_template_snapshot_json,input_snapshot_json,
       poster_object_key,video_object_key,provider_task_id,rendered_prompt,channel_snapshot_json,model_id,mime_type,byte_size,
       duration_seconds,aspect_ratio,resolution,error_code,error_message,submitted_at,completed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [version.id, version.taskId, version.suiteId, version.versionNo, version.status, version.videoPrompt, version.promptTemplateSnapshot, version.inputSnapshot,
        version.posterObjectKey, version.videoObjectKey, version.providerTaskId, version.renderedPrompt, version.channelSnapshot, version.modelId, version.mimeType, version.byteSize,
        version.durationSeconds, version.aspectRatio, version.resolution, version.errorCode, version.errorMessage, version.submittedAt, version.completedAt]);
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
