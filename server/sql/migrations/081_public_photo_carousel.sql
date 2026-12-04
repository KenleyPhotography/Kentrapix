CREATE TABLE IF NOT EXISTS site_carousel_photos (
  id uuid PRIMARY KEY,
  image bytea NOT NULL,
  alt_text varchar(160) NOT NULL,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS site_carousel_photos_order ON site_carousel_photos (position, created_at, id);
