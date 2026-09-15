CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS game_categories (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  PRIMARY KEY (game_id, category_id)
);

CREATE TABLE IF NOT EXISTS game_sources (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN ('official_store', 'developer', 'publisher', 'project', 'other')),
  display_name TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT,
  added_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'archived')),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bug_reports (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE RESTRICT,
  game_version TEXT NOT NULL,
  release_id TEXT REFERENCES translation_releases(id) ON DELETE RESTRICT,
  reporter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('new', 'triaged', 'in_progress', 'needs_info', 'fixed', 'released', 'duplicate', 'wont_fix')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  original_text TEXT,
  translated_text TEXT,
  translation_key TEXT,
  diagnostic_consent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL,
  game_id TEXT REFERENCES games(id) ON DELETE RESTRICT,
  bug_report_id TEXT REFERENCES bug_reports(id) ON DELETE RESTRICT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_threads (
  id TEXT PRIMARY KEY,
  space TEXT NOT NULL CHECK (space IN ('administration', 'publishers', 'users', 'moderation')),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  game_id TEXT REFERENCES games(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE RESTRICT,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  edited_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS game_sources_public_lookup
  ON game_sources (game_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS bug_reports_title_lookup
  ON bug_reports (game_id, game_version, release_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS notifications_user_lookup
  ON notifications (user_id, read_at, created_at DESC);

CREATE INDEX IF NOT EXISTS chat_messages_thread_lookup
  ON chat_messages (thread_id, created_at ASC);
