ALTER TABLE bookings ADD COLUMN IF NOT EXISTS photographer_viewed_at TIMESTAMPTZ;
ALTER TABLE portfolio_requests ADD COLUMN IF NOT EXISTS photographer_viewed_at TIMESTAMPTZ;

UPDATE portfolio_requests
SET photographer_viewed_at = created_at
WHERE status <> 'pending' AND photographer_viewed_at IS NULL;
