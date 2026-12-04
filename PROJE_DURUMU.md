# Proje Durumu — ritim

- **Profil:** `web` · **Dal:** `feat/notes-voice-offline-i18n` · **Son güncelleme:** 2026-12-04

## Özet
Ritim v2.8.0: React 19 + TS + Vite 8 SPA, Cloudflare Worker (`worker/`) + D1 (`migrations/`). **Canlıda gerçek kişisel
verilerle çalışıyor.** Bu dalda Notlar & Fikirler, sesli not, çizim, R2 medya, offline PWA ve TR/EN ekleniyor.
Şartname: `docs/NOTLAR_YOL_HARITASI.md` (görevler § ile atıf yapar).

## Kritik bağlam
- Durum: `GET/PUT /api/state`, diff yaması (`src/lib/patch.ts`, en çok 35 kayıt), revizyon kilidi → HTTP 409.
- Doğrulama: Zod şemaları `src/lib/*.ts` içinde, istemci + Worker ortak. Testler `node --experimental-strip-types --test tests/*.test.mjs`,
  Worker testleri `tests/helpers/sqlite-d1.mjs` (gerçek migrasyonlar + `maxQueries` bütçesi).
- Temel çizgi: 107/107 test, build ~123 kB gzip JS. Gezinme: `src/Tracker.tsx` `NAV_ITEMS`. Önizleme: `/onizleme` → `src/lib/demo.ts`.
- Tema: `src/palettes.css` 6 palet × açık/koyu; renkler yalnızca CSS değişkenleriyle.

## Tamamlananlar
- [x] Faz 0: Build_System `web` profili/doctor düzeltmeleri, `agentctl init`, şartname ve fazlı TASKS.md.

## Sıradaki Hedef
- Faz 1: veri modeli, `0003_notes.sql`, not/medya uçları, yedekleme ve önizleme verisi.

## Açık Sorular / Riskler
- React kökünde ErrorBoundary yok (Faz 2 ilk görevi). `test:smoke` henüz yok (Faz 2 ilk görevi).
- `Permissions-Policy: microphone=()` ses kaydını engelliyor (Faz 3'te `microphone=(self)`).
- Medya ikili dosyaları JSON yedeğine girmeyecek (§3.1); kullanıcıya uyarı gösterilecek.
