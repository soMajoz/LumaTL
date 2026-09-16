CREATE TABLE IF NOT EXISTS game_installations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  path TEXT NOT NULL,
  executable_path TEXT NOT NULL,
  detected_version TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'invalid', 'revoked')),
  last_verified_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, device_id, game_id, path)
);

CREATE TABLE IF NOT EXISTS launch_journal (
  id TEXT PRIMARY KEY,
  launch_session_id TEXT NOT NULL REFERENCES launch_sessions(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  stage TEXT NOT NULL CHECK (stage IN ('session_created', 'entitlement_verified', 'artifact_claimed', 'provider_started', 'game_started', 'heartbeat', 'game_exited', 'session_closed', 'failed')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE launch_sessions
  ADD COLUMN IF NOT EXISTS installation_id TEXT REFERENCES game_installations(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS game_installations_user_lookup
  ON game_installations (user_id, device_id, game_id, status);

CREATE INDEX IF NOT EXISTS launch_journal_session_lookup
  ON launch_journal (launch_session_id, created_at ASC);
