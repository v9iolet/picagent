import type { Pool } from "pg";
import type { HookCategory, HookFields, HookFilter, HookRecord } from "../../shared/viral-video-hooks.js";
import { builtinHooks } from "../viral-video/hook-seeds.js";

export interface HookCursor {
  sortOrder: number;
  id: string;
}
export interface HookRepository {
  listHooks(filter: HookFilter, after: HookCursor | null, limit: number): Promise<HookRecord[]>;
  hookCounts(): Promise<Partial<Record<HookCategory, number>>>;
  getHook(id: string): Promise<HookRecord | null>;
  createHook(hook: HookRecord): Promise<void>;
  updateHook(id: string, patch: Partial<HookFields>): Promise<HookRecord | null>;
  deleteHook(id: string): Promise<boolean>;
}

export class MemoryHookRepository implements HookRepository {
  private hooks = new Map(builtinHooks.map((row) => [row.id, structuredClone(row)]));
  private deleted = new Set<string>();
  async listHooks(filter: HookFilter, after: HookCursor | null, limit: number) {
    const rows = [...this.hooks.values()].filter(
      (row) =>
        !this.deleted.has(row.id) &&
        (filter === "all" || row.categoryCode === filter) &&
        (!after ||
          row.sortOrder > after.sortOrder ||
          (row.sortOrder === after.sortOrder && row.id > after.id)),
    );
    return structuredClone(
      rows.sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, limit),
    );
  }
  async hookCounts() {
    const counts: Partial<Record<HookCategory, number>> = {};
    for (const row of this.hooks.values())
      if (!this.deleted.has(row.id)) counts[row.categoryCode] = (counts[row.categoryCode] ?? 0) + 1;
    return counts;
  }
  async getHook(id: string) {
    id = id.toLowerCase();
    return structuredClone(this.deleted.has(id) ? null : (this.hooks.get(id) ?? null));
  }
  async createHook(row: HookRecord) {
    const id = row.id.toLowerCase();
    this.hooks.set(id, structuredClone({ ...row, id }));
  }
  async updateHook(id: string, patch: Partial<HookFields>) {
    id = id.toLowerCase();
    const row = this.hooks.get(id);
    if (!row || this.deleted.has(id)) return null;
    Object.assign(row, patch);
    return structuredClone(row);
  }
  async deleteHook(id: string) {
    id = id.toLowerCase();
    if (!this.hooks.has(id) || this.deleted.has(id)) return false;
    this.deleted.add(id);
    return true;
  }
}

const columns = {
  name: "name",
  intro: "intro",
  categoryCode: "category_code",
  videoSourceKind: "video_source_kind",
  videoObjectKey: "video_object_key",
  externalVideoUrl: "external_video_url",
  coverObjectKey: "cover_object_key",
  externalCoverUrl: "external_cover_url",
  durationSeconds: "duration_seconds",
  width: "width",
  height: "height",
  sortOrder: "sort_order",
} satisfies Record<keyof HookFields, string>;
const table = "suite_workbench.viral_video_hooks";
const projection = [
  "id",
  'created_at AS "createdAt"',
  'is_builtin AS "isBuiltin"',
  ...Object.entries(columns).map(
    ([key, col]) => `${col}${key === "durationSeconds" ? "::float8" : ""} AS "${key}"`,
  ),
].join(", ");
type DbHook = Omit<HookRecord, "createdAt"> & { createdAt: Date };
function fromDb(row: DbHook) {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

export class PostgresHookRepository implements HookRepository {
  constructor(protected readonly pool: Pool) {}
  async listHooks(filter: HookFilter, after: HookCursor | null, limit: number) {
    const { rows } = await this.pool.query<DbHook>(
      `SELECT ${projection} FROM ${table} WHERE deleted_at IS NULL
      AND ($1='all' OR category_code=$1) AND ($2::int IS NULL OR (sort_order,id)>($2,$3::uuid))
      ORDER BY sort_order,id LIMIT $4`,
      [filter, after?.sortOrder, after?.id, limit],
    );
    return rows.map(fromDb);
  }
  async hookCounts() {
    const { rows } = await this.pool.query(
      `SELECT category_code, count(*)::int AS count FROM ${table} WHERE deleted_at IS NULL GROUP BY category_code`,
    );
    return Object.fromEntries(rows.map((row) => [row.category_code, row.count]));
  }
  async getHook(id: string) {
    const { rows } = await this.pool.query<DbHook>(
      `SELECT ${projection} FROM ${table} WHERE id=$1 AND deleted_at IS NULL`,
      [id],
    );
    return rows[0] ? fromDb(rows[0]) : null;
  }
  async createHook(row: HookRecord) {
    const keys = Object.keys(columns) as Array<keyof HookFields>;
    const values = [row.id, row.createdAt, ...keys.map((key) => row[key])];
    await this.pool.query(
      `INSERT INTO ${table}(id,created_at,${Object.values(columns)}) VALUES (${values.map((_, i) => "$" + (i + 1))})`,
      values,
    );
  }
  async updateHook(id: string, patch: Partial<HookFields>) {
    const keys = (Object.keys(columns) as Array<keyof HookFields>).filter((key) => patch[key] !== undefined);
    if (!keys.length) return this.getHook(id);
    const { rows } = await this.pool.query<DbHook>(
      `UPDATE ${table} SET ${keys.map((key, i) => columns[key] + "=$" + (i + 2))},updated_at=now()
      WHERE id=$1 AND deleted_at IS NULL RETURNING ${projection}`,
      [id, ...keys.map((key) => patch[key])],
    );
    return rows[0] ? fromDb(rows[0]) : null;
  }
  async deleteHook(id: string) {
    return (
      (
        await this.pool.query(
          `UPDATE ${table} SET deleted_at=now(),updated_at=now() WHERE id=$1 AND deleted_at IS NULL`,
          [id],
        )
      ).rowCount === 1
    );
  }
}
