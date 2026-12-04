-- Yedekte `inventory` alanı VARSA (boş liste dahil) canlı envanter commit'te değiştirilir; yoksa dokunulmaz.
ALTER TABLE import_jobs ADD COLUMN inventory_present INTEGER NOT NULL DEFAULT 0;
