CREATE TABLE site_editorial (
  id smallint PRIMARY KEY CHECK (id = 1),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb
);
INSERT INTO site_editorial (id) VALUES (1);
CREATE TABLE blog_posts (
  id uuid PRIMARY KEY,
  title varchar(160) NOT NULL,
  category varchar(60) NOT NULL DEFAULT 'Inspiration',
  excerpt varchar(350) NOT NULL,
  body text NOT NULL,
  cover bytea,
  published smallint NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  published_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX blog_posts_public ON blog_posts (published, published_at DESC);
