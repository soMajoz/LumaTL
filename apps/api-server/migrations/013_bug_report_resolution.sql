ALTER TABLE bug_reports
  ADD COLUMN IF NOT EXISTS resolution_release_id TEXT REFERENCES translation_releases(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS bug_reports_resolution_release_lookup
  ON bug_reports (resolution_release_id)
  WHERE resolution_release_id IS NOT NULL;
