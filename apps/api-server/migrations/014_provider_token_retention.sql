ALTER TABLE launch_sessions
  ALTER COLUMN provider_token_hash DROP NOT NULL;

-- Retain active launch state while removing secrets from terminated,
-- already-expired, or pre-claim sessions from the old grant flow. An active
-- session with a non-null artifact claim is already issued and is retained.
UPDATE launch_sessions
   SET status = CASE
         WHEN status = 'active' AND expires_at <= NOW() THEN 'expired'
         ELSE status
       END,
       provider_token_hash = NULL,
       artifact_issued_at = NULL,
       closed_at = CASE
         WHEN status = 'active' AND expires_at <= NOW() THEN COALESCE(closed_at, NOW())
         ELSE closed_at
       END
 WHERE status <> 'active'
    OR expires_at <= NOW()
    OR artifact_issued_at IS NULL;
