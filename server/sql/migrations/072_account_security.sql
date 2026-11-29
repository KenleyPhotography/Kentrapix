ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT,
  ADD COLUMN IF NOT EXISTS mfa_pending_secret TEXT,
  ADD COLUMN IF NOT EXISTS mfa_pending_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT NOT NULL DEFAULT -1,
  ADD COLUMN IF NOT EXISTS mfa_recovery_hashes JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS mfa_challenges (
  token_hash VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_version INTEGER NOT NULL,
  remember BOOLEAN NOT NULL DEFAULT FALSE,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS mfa_challenges_expiry ON mfa_challenges(expires_at);
ALTER TABLE mfa_challenges ENABLE ROW LEVEL SECURITY;
UPDATE users SET token_version = token_version + 1 WHERE role = 'admin' AND must_change_password = 1;

CREATE TABLE IF NOT EXISTS photographer_message_reports (
  id UUID PRIMARY KEY,
  message_id UUID NOT NULL REFERENCES photographer_messages(id) ON DELETE CASCADE,
  reporter_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason VARCHAR(500) NOT NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(message_id, reporter_id)
);
ALTER TABLE photographer_message_reports ENABLE ROW LEVEL SECURITY;
