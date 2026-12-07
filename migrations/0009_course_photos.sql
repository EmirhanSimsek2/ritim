-- v3 Faz 4: Ders fotoğrafları (tahta/slayt arşivi, Ders -> Hafta -> Tarih gruplu).
CREATE TABLE course_photos(
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL,
  term_id TEXT NOT NULL,
  week INTEGER NOT NULL,
  taken_date TEXT NOT NULL,
  taken_at INTEGER NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_course_photos_group ON course_photos(course_id, week, taken_date);
