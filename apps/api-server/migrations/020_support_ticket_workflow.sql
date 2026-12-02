ALTER TABLE bug_reports
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

UPDATE bug_reports
   SET category = CASE
     WHEN lower(title) LIKE '%не найден перевод%' OR lower(title) LIKE '%missing translation%' THEN 'missing_translation'
     WHEN lower(title) LIKE '%ошибка перевода%' OR lower(title) LIKE '%translation error%' THEN 'translation_error'
     WHEN lower(title) LIKE '%перевод не применяется%' OR lower(title) LIKE '%translation not applied%' THEN 'translation_not_applied'
     WHEN lower(title) LIKE '%не удаётся выбрать папку%' OR lower(title) LIKE '%не удается выбрать папку%' THEN 'folder_selection'
     WHEN lower(title) LIKE '%после обновления%' THEN 'after_update'
     WHEN lower(title) LIKE '%не запускается%' OR lower(title) LIKE '%won''t launch%' THEN 'game_wont_launch'
     ELSE 'other'
   END
 WHERE category = 'other';

ALTER TABLE bug_reports
  ADD CONSTRAINT bug_reports_category_check
  CHECK (category IN ('missing_translation', 'translation_error', 'translation_not_applied', 'game_wont_launch', 'folder_selection', 'after_update', 'other'));

CREATE TABLE IF NOT EXISTS bug_report_messages (
  id TEXT PRIMARY KEY,
  bug_report_id TEXT NOT NULL REFERENCES bug_reports(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'internal')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE bug_report_attachments
  ADD COLUMN IF NOT EXISTS message_id TEXT REFERENCES bug_report_messages(id) ON DELETE CASCADE;

ALTER TABLE notification_outbox
  ADD COLUMN IF NOT EXISTS email_status TEXT NOT NULL DEFAULT 'disabled',
  ADD COLUMN IF NOT EXISTS email_attempts INTEGER NOT NULL DEFAULT 0 CHECK (email_attempts >= 0),
  ADD COLUMN IF NOT EXISTS next_email_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_email_error TEXT;

ALTER TABLE notification_outbox
  ADD CONSTRAINT notification_outbox_email_status_check
  CHECK (email_status IN ('disabled', 'pending', 'sending', 'sent', 'failed'));

CREATE INDEX IF NOT EXISTS bug_reports_customer_queue
  ON bug_reports (reporter_user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS bug_reports_staff_queue
  ON bug_reports (category, status, assigned_user_id, created_at DESC, id)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS bug_report_messages_thread_lookup
  ON bug_report_messages (bug_report_id, created_at ASC, id);
CREATE INDEX IF NOT EXISTS bug_report_attachments_message_lookup
  ON bug_report_attachments (message_id, created_at ASC, id)
  WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_outbox_email_pending_lookup
  ON notification_outbox (email_status, next_email_attempt_at, created_at)
  WHERE email_status IN ('pending', 'sending');
