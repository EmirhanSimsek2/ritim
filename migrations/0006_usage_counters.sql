-- Ücretsiz kota koruması: R2 işlemleri (aylık) ve Workers AI (günlük) sayaçları. Anahtar ör. 'r2a:2026-12', 'ai:2026-12-05'.
CREATE TABLE usage_counters(key TEXT PRIMARY KEY,amount INTEGER NOT NULL DEFAULT 0);
