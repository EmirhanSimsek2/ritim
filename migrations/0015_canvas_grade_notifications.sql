-- Per-assignment Canvas graded_at state and its independent notification preference.
-- state_key is "<course id>:<assignment id>"; "__initialized__" marks the silent first-run baseline.
ALTER TABLE notification_prefs ADD COLUMN grade_notifications_enabled INTEGER NOT NULL DEFAULT 1;

CREATE TABLE canvas_grade_notification_state (
  state_key TEXT PRIMARY KEY,
  graded_at TEXT NOT NULL
);
