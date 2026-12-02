ALTER TABLE games
  ADD COLUMN IF NOT EXISTS artwork_config JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS game_artwork (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  asset_kind TEXT NOT NULL CHECK (asset_kind IN ('shared', 'spotlight', 'card', 'portrait')),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  width INTEGER NOT NULL CHECK (width > 0 AND width <= 8192),
  height INTEGER NOT NULL CHECK (height > 0 AND height <= 8192),
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  content BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (game_id, asset_kind),
  CHECK (octet_length(content) = size_bytes),
  CHECK (width::BIGINT * height::BIGINT <= 40000000)
);

CREATE INDEX IF NOT EXISTS game_artwork_game_lookup ON game_artwork (game_id, asset_kind);
