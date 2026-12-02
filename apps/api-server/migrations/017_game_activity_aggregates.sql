-- Activity is derived from the existing launch journal. This migration adds
-- only a lookup index; raw paths, tokens, and diagnostic payloads remain out
-- of the user-facing aggregate response.
CREATE INDEX IF NOT EXISTS launch_journal_activity_lookup
  ON launch_journal (user_id, stage, launch_session_id, created_at ASC);
