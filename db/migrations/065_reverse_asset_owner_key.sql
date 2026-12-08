ALTER TABLE suite_workbench.reverse_reference_assets
  DROP CONSTRAINT IF EXISTS reverse_reference_assets_object_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS reverse_reference_assets_owner_object_uidx
  ON suite_workbench.reverse_reference_assets (COALESCE(owner_user_id, '00000000-0000-0000-0000-000000000000'::uuid), object_key);
