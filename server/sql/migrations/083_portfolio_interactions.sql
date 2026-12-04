CREATE TABLE portfolio_reviews (
  id varchar(36) PRIMARY KEY,
  staff_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment varchar(800) NOT NULL,
  public_consent boolean NOT NULL DEFAULT false,
  hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (staff_id, client_id)
);
CREATE INDEX portfolio_reviews_staff ON portfolio_reviews(staff_id, updated_at DESC);
CREATE TABLE portfolio_likes (
  photo_id varchar(36) NOT NULL REFERENCES portfolio_photos(id) ON DELETE CASCADE,
  user_id varchar(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(photo_id, user_id)
);
ALTER TABLE portfolio_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE portfolio_likes ENABLE ROW LEVEL SECURITY;
