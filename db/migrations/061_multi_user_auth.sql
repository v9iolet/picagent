ALTER TABLE suite_workbench.auth_users
  DROP CONSTRAINT IF EXISTS auth_users_role_check,
  ALTER COLUMN role SET DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE suite_workbench.auth_users ADD CONSTRAINT auth_users_role_check CHECK (role IN ('admin','user'));
CREATE UNIQUE INDEX IF NOT EXISTS auth_users_username_lower_uidx ON suite_workbench.auth_users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS auth_users_email_lower_uidx ON suite_workbench.auth_users (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS suite_workbench.auth_email_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_normalized TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register','reset_password','change_password','bind_email')),
  user_id UUID REFERENCES suite_workbench.auth_users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_email_codes_latest_idx ON suite_workbench.auth_email_codes (email_normalized, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_email_codes_expiry_idx ON suite_workbench.auth_email_codes (expires_at);
