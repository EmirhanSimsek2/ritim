# Report: My day on phones: no duplicate cards, honest buttons, lighter rows  Branch: feat/phone-today-2  Commit: 72c63c8  Implementer: Claude Code

## Özet
Telefonda okuma kartı kalktı, okuma kutusu formu açıyor; uyku kutusu uyku kartını açıp kapatıyor. Kayıt satırının tamamı düzenleme düğmesi, silme formun içinde. Öğrenme formu "+ Ekle" ile açılıyor.
Her genişlikte: Sabah / Akşam satırları günlüğü açıyor, kayıt formunda "Sil" var, etiket listesi senin derslerini gösteriyor, tarih alanında tek takvim ikonu var.
4 kayıt ve sayaçla 360x740 artık 2,94 ekran (önce 3,27). İkona dokununca tarih seçicinin açıldığı test panelinde görülemedi; bunu sen dene.

## Changed
- `src/tracker/TodayView.tsx` — local `TodayStats` (boxes + night card, per-day `key` on phones only); `ReadingCard` is desktop only.
- `src/tracker/Stat.tsx` — optional `action`; without it the same `<article>` as before.
- `src/tracker/CheckinCard.tsx`, `src/globals.css` — rows are buttons; evening icon colour by class.
- `src/tracker/EntryList.tsx` — phone row is one button, plain while offline / saving. Because the row is replaced while saving, it takes focus back itself when the form closes.
- `src/components/EntryForm.tsx`, `src/tracker/{TrackerModal.tsx,useEntryForms.ts}` — "Sil"; `removeEntry` now returns whether it deleted.
- `src/components/{LearningsCard,LearningReviewCard}.tsx`, `src/lib/learnings.ts` — `collapsible` form, user's courses in list and names. `ReviewView.tsx` needed no change (it already passes `state`).
- `src/today.css` (new) — date icon, check-in button, 44 px wide "Sil". The input box reaches over our icon: Chrome paints an indicator outside the input but gives it no clicks there.
- `src/today-phone.css` — new button styles; slightly tighter strip, rows, exams and day note (English was 3.04 screens before).
- `tests/today-phone.test.mjs` (new, 11 tests), `tests/smoke/today-phone.smoke.mjs` (only the reading-card lines replaced, new steps added). No new i18n keys.

## Verification
- `npm test`: 935 pass, 0 fail. After the last CSS trim, run in two halves: 533 + 402 pass; the second half first had 1 failure and passed on rerun (see Risks).
- `npm run test:smoke`: 24 pass, 0 fail. `npm run build`: pass; after the last CSS trim `vite build` and `tsc --noEmit` pass.
- First bundle: 248.78 kB gzip (before: 247.98 kB). First CSS: 20.96 kB gzip (before: 20.76 kB).
- `/onizleme`, 4 entries + timer, night card open, preview banner included: 360x740 TR 2.94, EN 2.99 screens; 375x812 TR 2.63.
- My day at 360 and 375: no sideways overflow, no visible text under 12 px, targets >= 44 px except the Projects card (see Risks).
- 1280: reading card, open learnings form and Edit / Delete are still there, no box is a button; typing a day in the date field works. Not compared with `main` pixel by pixel.

## Senin deneyeceklerin
1. Telefonda ve bilgisayarda tarih alanındaki takvim ikonuna dokun: tarih seçici açılmalı.
2. Uyku kutusuna dokun, geceyi değerlendir: kart açık kalmalı, kutuya yeniden dokununca kapanmalı.
3. Bir kayıt satırına dokun, "Sil" de, sonra "Geri al".
4. "Daha fazla" › "+ Ekle": listede kendi derslerin olmalı.

## Risks / open questions
- The browser pane opened no date picker, not even for an untouched date field, so only the click target was confirmed (the input receives it). Firefox keeps its own icon.
- Focus projects card, inside "Daha fazla": project names are 19 px tall and step boxes 22 px. They were like this before and `active-projects.css` is out of scope.
- `tests/worker-hardening.test.mjs:319` failed once in 4 full passes, then passed 25 single runs. Likely cause (not proven): it forbids `aaaa|bbbb` in a log that also holds random request ids. Not touched.

## Next step
Review with `/incele`.
