CREATE TABLE IF NOT EXISTS subscription_events (
  event_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  tier TEXT NOT NULL CHECK (tier IN ('free', 'vip', 'premium')),
  status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'paused', 'cancelled')),
  provider_reference TEXT,
  ends_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subscription_events_user_lookup
  ON subscription_events (user_id, received_at DESC);
