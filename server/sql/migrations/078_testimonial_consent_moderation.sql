ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS public_consent_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS moderation_status VARCHAR(12) NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS moderated_by VARCHAR(36) NULL REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS is_featured SMALLINT NOT NULL DEFAULT 0;

-- Existing public reviews have no recorded author consent, so hide them without deleting them.
UPDATE reviews SET is_public = 0, is_featured = 0 WHERE is_public <> 0;

CREATE INDEX IF NOT EXISTS idx_reviews_public_featured
  ON reviews (is_featured DESC, updated_at DESC)
  WHERE is_public = 1;
