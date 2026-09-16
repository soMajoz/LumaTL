CREATE TABLE IF NOT EXISTS staff_title_scopes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('translator', 'publisher', 'reviewer')),
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, game_id, role)
);

CREATE INDEX IF NOT EXISTS staff_title_scopes_active_lookup
  ON staff_title_scopes (user_id, status, game_id);
