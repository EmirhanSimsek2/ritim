-- Server-side Canvas grades snapshot for instant cross-device loads and new-grade push notifications.
-- Apply to remote D1 BEFORE deploying the Worker that reads/writes this table.

CREATE TABLE canvas_grades_cache (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
