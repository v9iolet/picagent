ALTER TABLE suite_workbench.suites
  DROP CONSTRAINT IF EXISTS suites_origin_check,
  ADD CONSTRAINT suites_origin_check CHECK (origin IN ('suite_studio', 'canvas', 'replica', 'aplus', 'viral_video'));
ALTER TABLE suite_workbench.suite_pipeline_runs
  DROP CONSTRAINT IF EXISTS suite_pipeline_runs_current_phase_check,
  ADD CONSTRAINT suite_pipeline_runs_current_phase_check CHECK (current_phase IN (
    'base_refining', 'structure_planning', 'category_prompting', 'image_generating',
    'replica_analyzing', 'aplus_planning', 'awaiting_confirmation', 'viral_scripting', 'video_generating', 'done'
  ));
-- Defer validation of existing rows (including newer stages) to 068 on replay.
ALTER TABLE prompt_library.prompt_templates
  DROP CONSTRAINT IF EXISTS prompt_templates_stage_check,
  ADD CONSTRAINT prompt_templates_stage_check CHECK (stage IN (
    'base_refine', 'plan', 'structure_plan', 'category_prompt', 'task_image', 'reverse_prompt',
    'listing_copy', 'replica_prompt', 'product_onboarding', 'aplus_plan', 'aplus_module_rule',
    'aplus_image', 'aplus_ai_write',
    'viral_video_script', 'viral_video_type_rule', 'viral_video_ai_write', 'viral_video_creator_prompt'
  )) NOT VALID;
ALTER TABLE prompt_library.prompt_template_versions
  DROP CONSTRAINT IF EXISTS prompt_template_versions_stage_check,
  ADD CONSTRAINT prompt_template_versions_stage_check CHECK (stage IN (
    'base_refine', 'plan', 'structure_plan', 'category_prompt', 'task_image', 'reverse_prompt',
    'listing_copy', 'replica_prompt', 'product_onboarding', 'aplus_plan', 'aplus_module_rule',
    'aplus_image', 'aplus_ai_write',
    'viral_video_script', 'viral_video_type_rule', 'viral_video_ai_write', 'viral_video_creator_prompt'
  )) NOT VALID;

CREATE TABLE IF NOT EXISTS suite_workbench.viral_video_batches (
  suite_id uuid PRIMARY KEY REFERENCES suite_workbench.suites ON DELETE CASCADE,
  input_snapshot_json jsonb NOT NULL,
  product_card_snapshot_json jsonb,
  hook_snapshot_json jsonb,
  creator_snapshot_json jsonb,
  plan_snapshot_json jsonb
);

CREATE TABLE IF NOT EXISTS suite_workbench.viral_video_product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suite_id uuid NOT NULL REFERENCES suite_workbench.viral_video_batches ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 5),
  filename text NOT NULL,
  mime_type text NOT NULL,
  sha256 text NOT NULL,
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  object_key text NOT NULL,
  thumbnail_object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (suite_id, ordinal)
);

CREATE TABLE IF NOT EXISTS suite_workbench.viral_video_hooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  category_code text NOT NULL CHECK (category_code IN ('sensory_impact','painpoint_strike','suspense_reveal','talking_hook','scene_transition','product_closeup')),
  intro text NOT NULL CHECK (length(intro) BETWEEN 1 AND 200),
  video_source_kind text NOT NULL CHECK (video_source_kind IN ('upload','external_url')),
  video_object_key text,
  external_video_url text,
  cover_object_key text,
  external_cover_url text,
  duration_seconds numeric NOT NULL CHECK (duration_seconds BETWEEN 2 AND 15),
  width integer,
  height integer,
  is_builtin boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS suite_workbench.viral_video_creators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind text NOT NULL CHECK (source_kind IN ('system_preset','personal_upload','ai_generated')),
  name text NOT NULL,
  region_keys jsonb NOT NULL DEFAULT '[]',
  profile_summary text NOT NULL,
  form_snapshot_json jsonb,
  object_key text,
  thumbnail_object_key text,
  external_image_url text,
  is_builtin boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS suite_workbench.viral_video_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suite_id uuid NOT NULL REFERENCES suite_workbench.viral_video_batches ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 5),
  script_type text NOT NULL,
  title text NOT NULL,
  storyboard_summary text NOT NULL,
  post_copy_json jsonb,
  current_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (suite_id, ordinal),
  UNIQUE (id, suite_id)
);

CREATE TABLE IF NOT EXISTS suite_workbench.viral_video_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL,
  suite_id uuid NOT NULL,
  version_no integer NOT NULL CHECK (version_no >= 1),
  status text NOT NULL CHECK (status IN ('pending','running','completed','failed')),
  prompt_template_snapshot_json jsonb NOT NULL,
  video_prompt text NOT NULL,
  rendered_prompt text,
  input_snapshot_json jsonb NOT NULL,
  provider_task_id text,
  channel_snapshot_json jsonb,
  model_id text,
  video_object_key text,
  poster_object_key text,
  mime_type text,
  byte_size bigint,
  duration_seconds integer,
  aspect_ratio text,
  resolution text,
  error_code text,
  error_message text,
  submitted_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (task_id, suite_id) REFERENCES suite_workbench.viral_video_tasks(id, suite_id) ON DELETE CASCADE,
  UNIQUE (task_id, version_no),
  UNIQUE (task_id, id)
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'suite_workbench.viral_video_tasks'::regclass
                 AND conname = 'viral_video_tasks_current_version_fk') THEN
    ALTER TABLE suite_workbench.viral_video_tasks
      ADD CONSTRAINT viral_video_tasks_current_version_fk FOREIGN KEY (id,current_version_id)
        REFERENCES suite_workbench.viral_video_versions(task_id,id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS viral_video_versions_active_idx
  ON suite_workbench.viral_video_versions(status) WHERE status IN ('pending','running');
