-- Morning digest push, Canvas announcement scan into the suggestion queue, and job health for both.
-- Apply to remote D1 BEFORE deploying the Worker that reads these columns.

ALTER TABLE notification_prefs ADD COLUMN digest_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notification_prefs ADD COLUMN digest_hour INTEGER NOT NULL DEFAULT 7;
ALTER TABLE notification_prefs ADD COLUMN digest_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE notification_prefs ADD COLUMN canvas_enabled INTEGER NOT NULL DEFAULT 1;

-- 'mail' (AGÜ Apps Script) or 'canvas' (announcement scan); link = Canvas announcement URL.
ALTER TABLE mail_suggestions ADD COLUMN source TEXT NOT NULL DEFAULT 'mail';
ALTER TABLE mail_suggestions ADD COLUMN link TEXT;

-- Last success / failure of scheduled jobs ('canvas', 'digest') for the health line.
CREATE TABLE job_status(
  name TEXT PRIMARY KEY,
  last_ok_at INTEGER,
  last_error_at INTEGER,
  last_error TEXT
);
