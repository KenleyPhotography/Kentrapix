ALTER TABLE photographer_profiles ADD COLUMN IF NOT EXISTS profession varchar(20) NOT NULL DEFAULT 'photographer';
ALTER TABLE photographer_profiles ADD CONSTRAINT photographer_profiles_profession_check CHECK (profession IN ('photographer', 'graphic_designer'));
