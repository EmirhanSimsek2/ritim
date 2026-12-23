# Report: Simplify My day on phones, readable phone text, running timer on top  Branch: feat/phone-today  Commit: a68cbdf  Implementer: Claude Code

## Özet
Telefonda Günüm 5,2 ekrandan 2,4 ekrana indi (375x812, önizleme bandı dahil); az kullanılan kartlar kapalı "Daha fazla" satırında, hiçbir özellik silinmedi.
Telefonda yazılar en az 12 px, başlık ve kart metinleri 14 px. Çalışan sayaç her genişlikte Günüm'ün en üstünde. Masaüstünde başka görünür değişiklik yok.

## Changed
- `src/tracker/TodayView.tsx` — phone / desktop branch on `usePhoneViewport()`; timer strip first at every width.
- `src/tracker/{FocusStrip,WeekChartCard,CheckinCard,HorizonCard,ReadingCard}.tsx` — extracted sections, desktop markup unchanged.
- `src/tracker/TodayMore.tsx` — closed `<details>`; the summary lists only the cards that can appear.
- `src/tracker/HorizonCard.tsx` — phone: 3 rows in total, exams and project deadlines merged by date, undated exams last.
- `src/tracker/EntryList.tsx` — phone: newest 3 entries plus "Tümünü gör (n)"; reset by a per-day `key`.
- `src/today-phone.css` — phone layout under `.today-phone`.
- `src/*.css` (32 files) — phone rules raised in place; one phone block at the end of each file for base rules that were too small.
- `src/courses-schedule.css` — phone timetable: course codes wrap; at 12 px "MATH 207" was cut to "MAT…".
- `src/learnings.css`, `src/workspace.css` — removed the dead strip rule and the full-width "Kayıt ekle" rule that no longer matches.
- `src/i18n/{tr,en}/today.ts` — `showAll`, `showFewer`, `more`.
- `tests/phone-font-size.test.mjs`, `tests/smoke/today-phone.smoke.mjs`, `tests/smoke/harness.mjs` (`width` option).

## Verification
- `npm test`: 924 pass, 0 fail. `npm run test:smoke`: 24 pass, 0 fail (existing smoke files unchanged). `npm run build`: pass.
- First bundle: 247.98 kB gzip (before: 247.05 kB). First CSS: 20.76 kB gzip (before: 20.07 kB).
- My day height, "More" closed: 375x812 TR 2.37 screens; 360x740 TR 2.63, EN 2.70. Before: 5.21 at 375x812.
- 360x740, all 12 tabs in TR and EN: no sideways overflow; under 12 px only the notification badge and compact time blocks (10 px).
- Bottom nav labels: 12 px, one line at 360 px in TR and EN; the 11 px fallback was not needed.
- Desktop 1280, no timer running: text, font size, width and height of every text element match `main` on all 12 tabs. With a timer the strip is first, with an 18 px gap below it.

## Senin deneyeceklerin
1. Telefonda Günüm'ü aç: sıra kayıtlar, özet, uyku, enerji, ufuk, "Daha fazla" olmalı; "Daha fazla"yı açıp kartları kullan.
2. Dörtten fazla kaydı olan bir günde "Tümünü gör" düğmesini dene.
3. Bir oturum başlat, Günüm'e dön: sayaç şeridi en üstte olmalı (masaüstünde de).
4. Gerçek ders programını telefonda aç: ders kodları okunuyor mu?

## Risks / open questions
- The 2.7 limit holds for the preview day, which has no entries. With 4 entries and a timer, 360x740 measured 3.27 screens before the last spacing trim; Edit / Delete take a separate 44 px line per entry.
- Exams known only by week ("14. hafta") are sorted by that week, as elsewhere in the app; only exams with no week go last.
- A 50 min timetable block still clips a long code ("MATH 103/165").
- Font rules use 720 px, the My day layout uses the 760 px / landscape hook: a landscape phone gets the short layout with desktop font sizes.
- Checked in an emulated viewport, not on a real phone; most dialogs were not checked one by one.

## Next step
Review with `/incele`, then merge to `main` (already live as `405b0e4f`).
