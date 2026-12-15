ALTER TABLE suite_workbench.viral_video_hooks
  ADD COLUMN IF NOT EXISTS techniques text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS product_categories text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS required_features text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS markets text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS languages text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS speech_mode text NOT NULL DEFAULT 'none'
    CHECK (speech_mode IN ('none', 'voiceover', 'on_camera')),
  ADD COLUMN IF NOT EXISTS aspect_ratio text NOT NULL DEFAULT '9:16'
    CHECK (aspect_ratio IN ('9:16', '1:1', '16:9')),
  ADD COLUMN IF NOT EXISTS compatible_types text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS reveal_at_ms integer
    CHECK (reveal_at_ms BETWEEN 0 AND duration_seconds * 1000);

CREATE INDEX IF NOT EXISTS viral_video_hooks_product_categories_idx
  ON suite_workbench.viral_video_hooks USING gin (product_categories) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS viral_video_hooks_languages_idx
  ON suite_workbench.viral_video_hooks USING gin (languages) WHERE deleted_at IS NULL;
