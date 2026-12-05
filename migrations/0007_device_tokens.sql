-- §10: Masaüstü Hızlı Not yardımcısının cihaz anahtarları. Anahtarın kendisi hiç saklanmaz, yalnızca SHA-256 özeti.
-- Bu anahtarlar yalnızca POST /api/quick-notes için geçerlidir; veri okuyamaz, not düzenleyemez veya silemez.
CREATE TABLE device_tokens(
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
