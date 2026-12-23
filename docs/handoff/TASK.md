# Task: Simplify My day on phones, readable phone text, running timer on top  Branch: feat/phone-today (create from main)  Planner: Claude Code

## Goal
The critical findings of the 2026-12-23 phone UI audit. In the 375x812 preview My day is 5.2 screens long (K1), 91 of its 133 texts are
under 12 px (K2), and a running timer sits 3.1 screens down (K3). No feature is removed; desktop changes only by the timer strip moving up.

## Scope
- Touch: `src/tracker/TodayView.tsx`, `src/tracker/EntryList.tsx`, new small section components in `src/tracker/`, new `src/today-phone.css`,
  `src/learnings.css` (line 2), font sizes in phone rules of `src/*.css`, `src/i18n/{tr,en}/today.ts`, `tests/smoke/harness.mjs`, new tests.
- Do not touch: bottom nav order, "Diğer" menu, + Kıvılcım button, Settings, Focus/Notes/Projects layout, merging the sleep/reading
  duplicates (O1-O11 are separate tasks), Worker, schema, migrations. No new package, no deploy, no push.

## Steps
1. **K3:** Move the `focus-strip` block (`TodayView.tsx:511-529`) to the very top of My day at every width, before the mail banner. Give it a
   bottom margin and delete the now dead rule `learnings.css:2`.
2. **K1, prepare:** Extract the horizon, check-in, reading and week chart sections of `TodayView.tsx` into components, markup unchanged.
3. **K1, phone order:** Branch on `usePhoneViewport()` (`src/lib/device.ts:28`), not on CSS `display: none`, so nothing is mounted twice. Order:
   timer strip, mail banner, academic strip, entries, stats, sleep night, check-in, horizon, then a closed `<details>` "Daha fazla" / "More"
   holding reading, habits link, learnings, active projects, learning review, low stock. Its summary names the contents and is >= 44 px tall.
   Desktop keeps today's order and all sections. Hook the new CSS to a class, because the hook's limit (760 px, or a landscape phone)
   is wider than the 720 px CSS breakpoint.
4. On phones leave out the week chart (it stays in Haftalık bakış, `ReviewView.tsx:155`) and cap the horizon card at 3 rows in total
   (exams + project deadlines, nearest first; undated exams last). "Takvimi aç" stays.
5. On phones show the newest 3 entries with a "Tümünü gör (n)" / "Show all (n)" toggle (`aria-expanded`), reset when the date changes. Put the
   date controls and "Kayıt ekle" on fewer lines, tighten the empty state, and keep touch targets >= 44 px.
6. **K2:** On phones no text is under 12 px, and body text (entry titles, exam titles, card copy) is 14 px or more. Edit values in place in the
   `max-width: 720px` rules (mainly `globals.css:7`; also `habits`, `timeline`, `workspace`, `palettes`) and add phone overrides, in the same
   file, for base rules under 12 px. Do not use one late override file: lazy tab CSS loads after it. Desktop sizes stay as they are.
   Exceptions: notification badge, and text in `.time-block.compact` (10 px minimum, the block height is fixed).
7. Bottom nav labels become 12 px and must fit on one line at 360 px in TR and EN; if one does not, use 11 px there and say so in REPORT.
8. Tests: a unit test that fails on any `font-size` under 12 px inside a `max-width: 720px` block of `src/*.css`, with the exceptions listed
   by name; a phone smoke test in its own file. Let `mountPreview` take a width (default 1280); happy-dom cannot match the comma query
   in `device.ts`, see the workaround in `tests/notes-blank-discard.test.mjs:41`.

## Done when
- Phone smoke test: "More" starts closed and opens, no `.week-chart`, entry toggle works, a started timer's strip comes first in My day.
- Existing smoke tests (`today-diary`, `sleep-night`, `projects-focus`, `offline-readonly`, `state-conflict`) pass unchanged.
- `npm test`, `npm run build` and `npm run test:smoke` pass; REPORT gives the first bundle size next to 247.05 kB gzip.
- Browser check is part of this task: `/onizleme` at 375x812 and 360x740. My day <= 2.7 screens with "More" closed (preview banner included),
  no text under 12 px on any tab except step 6/7 exceptions, no sideways overflow or cut-off labels, desktop 1280 looks the same but the strip.
