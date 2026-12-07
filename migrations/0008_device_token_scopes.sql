-- v3 Faz 3: Cihaz anahtarlarına yetki kapsamı (scope) eklenir.
-- Eski anahtarlar varsayılan olarak yalnızca 'quick-note' kapsamıyla çalışmaya devam eder.
ALTER TABLE device_tokens ADD COLUMN scopes TEXT NOT NULL DEFAULT 'quick-note';
