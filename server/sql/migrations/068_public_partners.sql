CREATE TABLE site_partners (
  id uuid PRIMARY KEY,
  name varchar(100) NOT NULL,
  website varchar(500) NOT NULL DEFAULT '',
  logo bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
