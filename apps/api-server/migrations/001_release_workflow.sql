CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('customer', 'translator', 'publisher', 'reviewer', 'moderator', 'admin', 'super_admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  engine TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS publisher_title_scopes (
  publisher_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (publisher_id, game_id)
);

CREATE TABLE IF NOT EXISTS translation_releases (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  package_id TEXT NOT NULL UNIQUE,
  translation_version TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('free', 'vip', 'premium')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'uploaded', 'validating', 'pending_review', 'approved', 'published', 'rejected', 'withdrawn', 'archived', 'quarantined')),
  release_sequence INTEGER NOT NULL CHECK (release_sequence > 0),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status <> 'published' OR published_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS release_compatibilities (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES translation_releases(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('exact', 'fingerprint')),
  game_version TEXT,
  fingerprint TEXT,
  CHECK (
    (kind = 'exact' AND game_version IS NOT NULL AND fingerprint IS NULL)
    OR (kind = 'fingerprint' AND game_version IS NULL AND fingerprint IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES translation_releases(id) ON DELETE RESTRICT,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('publish', 'withdraw', 'archive', 'restore')),
  requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  decision_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS translation_releases_active_lookup
  ON translation_releases (game_id, status, published_at DESC);

CREATE INDEX IF NOT EXISTS release_compatibilities_version_lookup
  ON release_compatibilities (game_version);

CREATE INDEX IF NOT EXISTS approval_requests_pending_lookup
  ON approval_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_events_target_lookup
  ON audit_events (target_type, target_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS approval_requests_one_pending_kind
  ON approval_requests (release_id, kind)
  WHERE status = 'pending';
