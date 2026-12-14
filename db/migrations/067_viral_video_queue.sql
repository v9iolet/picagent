-- A redelivered submit must never repeat an ambiguous paid request. The poll
-- cursor names the one job allowed to advance a running version.
ALTER TABLE suite_workbench.viral_video_versions
  ADD COLUMN IF NOT EXISTS submission_claimed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS poll_job_key text;
