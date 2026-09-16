CREATE TABLE IF NOT EXISTS revoked_access_sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS revoked_access_sessions_user_lookup
  ON revoked_access_sessions (user_id, revoked_at DESC);
