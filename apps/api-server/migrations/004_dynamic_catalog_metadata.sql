ALTER TABLE games ADD COLUMN IF NOT EXISTS cover_url TEXT NOT NULL DEFAULT '';
ALTER TABLE games ADD COLUMN IF NOT EXISTS subscription_tier TEXT NOT NULL DEFAULT 'free';
ALTER TABLE games ADD COLUMN IF NOT EXISTS translation_version TEXT NOT NULL DEFAULT '0.0.0';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'games_subscription_tier_check'
  ) THEN
    ALTER TABLE games ADD CONSTRAINT games_subscription_tier_check CHECK (subscription_tier IN ('free', 'vip', 'premium'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS games_catalog_lookup ON games (status, subscription_tier, updated_at DESC);
