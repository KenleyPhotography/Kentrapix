CREATE TABLE IF NOT EXISTS site_carousel (
  id uuid PRIMARY KEY,
  caption varchar(200) NOT NULL DEFAULT '',
  image bytea NOT NULL,
  hidden boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
