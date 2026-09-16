CREATE TABLE IF NOT EXISTS translation_release_archive (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES translation_releases(id) ON DELETE RESTRICT,
  snapshot JSONB NOT NULL,
  archived_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  purged_at TIMESTAMPTZ,
  purged_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  CHECK (purged_at IS NULL OR purged_by IS NOT NULL)
);

ALTER TABLE launch_sessions
  ADD COLUMN IF NOT EXISTS artifact_issued_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS translation_release_archive_active
  ON translation_release_archive (release_id)
  WHERE purged_at IS NULL;

CREATE INDEX IF NOT EXISTS translation_release_archive_lookup
  ON translation_release_archive (archived_at DESC, release_id);
