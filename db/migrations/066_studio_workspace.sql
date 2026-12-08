ALTER TABLE suite_workbench.listing_copy_jobs ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
UPDATE suite_workbench.listing_copy_jobs j SET owner_user_id = s.owner_user_id
FROM suite_workbench.suites s WHERE j.source_suite_id = s.id AND j.owner_user_id IS NULL AND s.owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS listing_jobs_workspace ON suite_workbench.listing_copy_jobs(owner_user_id, updated_at DESC);

ALTER TABLE suite_workbench.reverse_plans DROP CONSTRAINT IF EXISTS reverse_plans_idempotency_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS reverse_plans_workspace_key ON suite_workbench.reverse_plans
  ((COALESCE(owner_user_id, '00000000-0000-0000-0000-000000000000'::uuid)), idempotency_key);
