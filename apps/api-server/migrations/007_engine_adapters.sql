ALTER TABLE games ADD COLUMN IF NOT EXISTS adapter_id TEXT NOT NULL DEFAULT 'renpy-memory-provider';

CREATE INDEX IF NOT EXISTS games_adapter_lookup
  ON games (engine, adapter_id, status);
