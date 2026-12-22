-- Timed per-event reminder pushes (exams/quizzes, assignments, lectures) driven by a per-minute cron.
-- Apply to remote D1 BEFORE deploying the Worker that reads these.

-- JSON prefs (src/lib/event-reminders.ts eventReminderPrefsSchema); '' means defaults.
ALTER TABLE notification_prefs ADD COLUMN event_reminders TEXT NOT NULL DEFAULT '';

-- Precomputed reminder queue for the next ~48 h, so the per-minute run reads one small row instead of parsing
-- the whole config. `source` is the input signature (config revision, Canvas cache time, prefs time);
-- `next_at` is the earliest fire time still ahead, so the queue JSON is only read when something is due.
CREATE TABLE reminder_cache(
  id TEXT PRIMARY KEY CHECK(id='owner'),
  source TEXT NOT NULL,
  built_at INTEGER NOT NULL,
  horizon_end INTEGER NOT NULL,
  next_at INTEGER,
  queue TEXT NOT NULL
);

-- The hourly 60-day cleanup filters on sent_at; reminders add rows, so avoid a full scan each hour.
CREATE INDEX notification_sent_log_sent_at ON notification_sent_log(sent_at);
