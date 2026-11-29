CREATE TABLE IF NOT EXISTS photographer_messages (
  id UUID PRIMARY KEY,
  author_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS photographer_messages_recent ON photographer_messages(created_at DESC, id DESC);
ALTER TABLE photographer_messages ENABLE ROW LEVEL SECURITY;
