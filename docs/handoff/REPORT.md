# Report: Stop losing or misdating course announcements (audit K1–K5)  Branch: claude/announcement-criticals  Commit: see `git log -1 -- migrations/0016_suggestion_time_and_content_hash.sql`  Implementer: Claude Code

## Özet
Ders iptalleri ve düzeltme mailleri artık kaybolmuyor, sınav saati öneriye ve sınav formuna geçiyor. "Yarın" mailin geldiği güne
göre, yılsız tarihler en yakın yıla göre çözülüyor. Mail ayarları son gerçek maili gösteriyor ve 7 gün mail gelmezse uyarıyor.

## Changed
- `migrations/0016_*.sql` — `start_time`, `content_hash` on `mail_suggestions`; `job_status` row `mail` seeded from the last mail card.
- `src/lib/mail-suggestions.ts` — K1 class-change wordings, `courseMessage`; K2 `startTime` + `extractTimesFromText`; K3 `mailContentKey`; K4 nearest year.
- `src/lib/canvas-announcements.ts`, `worker/canvas-sync.ts` — K1: only an exam is hidden by a listed exam; fresh undated cancellations are kept.
- `worker/mail-ingest.ts` — AI prompt with time and cancellation rules, text-aware copy check, mail day as reference date, job `mail`.
- `worker/job-status.ts`, `src/lib/mail-actions.ts`, `MailSyncSettings.tsx`, i18n — K5 last real mail and the 7-day hint.
- `worker/mcp.ts` — `add_exam` takes `time` and `kind`. `useMailSuggestions.ts`, `MailSuggestionsCard.tsx` — time on the card and in the form.
- `tests/fixtures/announcements.mjs` (18 anonymised wordings), `tests/announcement-pipeline.test.mjs`, `tests/mcp.test.mjs`.

## Verification (Node 26 locally)
- `npm test`: 1085 passed, 0 failed. `npm run build`: passed. `npm run test:smoke`: 35 passed, 0 failed. No existing test was changed or weakened.
- The existing 10-mail batch test still stays within its limit of 42 D1 queries.

## Senin deneyeceklerin
1. Ayarlar › AGÜ Mail: "Son gerçek mail" satırı ve bağlantının altında "Son bağlantı" görünmeli.
2. Saati yazan yeni bir sınav önerisinde kartta "6 Oca · 09:15" gibi saat olmalı; "Sınavlara ekle" formu saatle açılmalı.
3. Claude'da Ritim bağlantısını yenile (yoksa `add_exam` saat alanı görünmez), sonra saatli bir sınav ekletip kontrol et.

## Risks / open questions
- The real AI model was not called: its use of `startTime` and of "cancellation" for moved exams shows only with live announcements.
- A copy whose text differs slightly now opens a second card (accepted: better than losing a correction).
- An announcement already marked as seen is not scanned again, so cancellations missed before this release stay missed.
- All Canvas posts now reach the AI (about one a day; the cap is ten). If the cap is full, a post without a known wording is still lost.

## Next step
Package 2 of the audit: O1, O2, O3, D1, D2, D3 (dropped-course filter, date ranges, duplicate mail/Canvas cards).
