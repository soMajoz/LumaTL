CREATE TABLE IF NOT EXISTS api_rate_limit_windows (
  bucket_key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS api_rate_limit_windows_cleanup_lookup
  ON api_rate_limit_windows (updated_at);
