-- v3 Faz 5: PWA Web Push abonelikleri, bildirim tercihleri ve tekrar gönderim koruması.
CREATE TABLE push_subscriptions(
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE notification_prefs(
  id TEXT PRIMARY KEY,
  reading_enabled INTEGER NOT NULL DEFAULT 1,
  reading_hour INTEGER NOT NULL DEFAULT 21,
  exam_enabled INTEGER NOT NULL DEFAULT 1,
  exam_days_before TEXT NOT NULL DEFAULT '3,1',
  updated_at INTEGER NOT NULL
);

CREATE TABLE notification_sent_log(
  dedupe_key TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
