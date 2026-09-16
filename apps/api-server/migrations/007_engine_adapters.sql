ALTER TABLE games ADD COLUMN IF NOT EXISTS adapter_id TEXT NOT NULL DEFAULT 'renpy-memory-provider';
ALTER TABLE games ADD COLUMN IF NOT EXISTS identity_rules JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS games_adapter_lookup
  ON games (engine, adapter_id, status);
