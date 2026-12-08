CREATE TABLE IF NOT EXISTS suite_workbench.user_model_settings (
  user_id uuid PRIMARY KEY REFERENCES suite_workbench.auth_users(id) ON DELETE CASCADE,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE suite_workbench.suites
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS suites_owner_updated_idx
  ON suite_workbench.suites (owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS suites_owner_origin_updated_idx
  ON suite_workbench.suites (owner_user_id, origin, updated_at DESC);

ALTER TABLE suite_workbench.product_cards
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS product_cards_owner_status_updated_idx
  ON suite_workbench.product_cards (owner_user_id, status, updated_at DESC);

ALTER TABLE suite_workbench.product_onboarding_sessions
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS product_onboarding_sessions_owner_status_updated_idx
  ON suite_workbench.product_onboarding_sessions (owner_user_id, status, updated_at DESC);

ALTER TABLE suite_workbench.reverse_plans
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS reverse_plans_owner_updated_idx
  ON suite_workbench.reverse_plans (owner_user_id, updated_at DESC);

ALTER TABLE suite_workbench.reverse_reference_assets
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS reverse_reference_assets_owner_status_updated_idx
  ON suite_workbench.reverse_reference_assets (owner_user_id, status, updated_at DESC);

ALTER TABLE suite_workbench.viral_video_creators
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS viral_video_creators_owner_created_idx
  ON suite_workbench.viral_video_creators (owner_user_id, created_at DESC) WHERE deleted_at IS NULL;

ALTER TABLE suite_workbench.viral_video_hooks
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id);
CREATE INDEX IF NOT EXISTS viral_video_hooks_owner_order_idx
  ON suite_workbench.viral_video_hooks (owner_user_id, sort_order, id) WHERE deleted_at IS NULL;

-- NULL owners share one scope for legacy callers and offline repositories.
ALTER TABLE suite_workbench.library_resource_deletions
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id),
  DROP CONSTRAINT IF EXISTS library_resource_deletions_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS library_resource_deletions_owner_resource_uidx
  ON suite_workbench.library_resource_deletions (COALESCE(owner_user_id, '00000000-0000-0000-0000-000000000000'::uuid), resource_id);

ALTER TABLE suite_workbench.idempotency_keys
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id),
  DROP CONSTRAINT IF EXISTS idempotency_keys_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS idempotency_keys_owner_scope_key_uidx
  ON suite_workbench.idempotency_keys (COALESCE(owner_user_id, '00000000-0000-0000-0000-000000000000'::uuid), scope, key);

ALTER TABLE suite_workbench.image_edit_idempotency
  ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES suite_workbench.auth_users(id),
  DROP CONSTRAINT IF EXISTS image_edit_idempotency_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS image_edit_idempotency_owner_key_uidx
  ON suite_workbench.image_edit_idempotency (COALESCE(owner_user_id, '00000000-0000-0000-0000-000000000000'::uuid), idempotency_key);
