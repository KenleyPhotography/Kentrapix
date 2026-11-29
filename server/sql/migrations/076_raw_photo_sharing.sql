CREATE TABLE IF NOT EXISTS raw_photo_shares (
  id UUID PRIMARY KEY,
  sender_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL,
  filename VARCHAR(255) NOT NULL,
  file_size BIGINT NOT NULL,
  storage_key VARCHAR(500) NOT NULL,
  preview_key VARCHAR(500),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_raw_shares_recipient ON raw_photo_shares(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_raw_shares_sender ON raw_photo_shares(sender_id, created_at DESC);
ALTER TABLE raw_photo_shares ENABLE ROW LEVEL SECURITY;
