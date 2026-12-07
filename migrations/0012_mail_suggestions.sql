-- v3 Faz 7 (A hattı): Aboneliksiz, ücretsiz AGÜ mail önerileri ve acil mail push tercihi.
CREATE TABLE mail_suggestions(
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  urgency TEXT NOT NULL,
  course_id TEXT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  sender TEXT NOT NULL,
  subject TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX mail_suggestions_status_idx ON mail_suggestions(status, received_at DESC);

ALTER TABLE notification_prefs ADD COLUMN mail_enabled INTEGER NOT NULL DEFAULT 1;
