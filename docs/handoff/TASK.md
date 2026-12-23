# Task: My day on phones: no duplicate cards, honest buttons, lighter rows  Branch: feat/phone-today-2 (create from main)  Planner: Claude Code

## Goal
Phone UI audit, batch 2 (O1, O4, O5, O6, D5), on top of `a68cbdf`: no duplicates, no button line per entry, form on demand. No feature is removed.

## Scope
- Touch: `src/tracker/{TodayView,Stat,EntryList,CheckinCard,TrackerModal,ReviewView}.tsx`, `src/tracker/useEntryForms.ts`, `src/lib/learnings.ts`,
  `src/components/{EntryForm,LearningsCard,LearningReviewCard}.tsx`, `src/today-phone.css`, one new small CSS file if needed, `globals.css`
  (check-in rule only), `src/i18n/{tr,en}`, tests. "Phone" means the `phone` branch in `TodayView.tsx:121`; desktop changes only at "every width".
- Do not touch: nav, "Diğer" menu, + Kıvılcım button, Settings, Focus, Notes, Projects, Worker, schema. No new package, no deploy, no push.

## Steps
1. **O1 reading (phone):** the reading box (`TodayView.tsx:274`) opens the reading form; its note shows the goal status of `ReadingCard` (met,
   missed, or done / goal) with the book. Then drop `ReadingCard` and its name from "Daha fazla". Desktop keeps the card.
2. **O1 sleep (phone):** the sleep box toggles `SleepNightCard` right below the boxes (`aria-expanded`, `aria-controls`). Initially open only if
   the shown day is today and `sleepQuality` is unset; reset per day with a `key`. Rating must not close it ("Uykuya dalmakta zorlandım" can
   still be tapped). Keep the card's current condition (`TodayView.tsx:282`).
3. `Stat` gets an optional action: only then a `<button type="button">` with a small chevron. Keep the inner `div`, `strong`, `p` (CSS selects
   `.stat-card>div`, `.stat-card>p`). If the action is unavailable (future day, offline reading, no sleep card) render the plain `<article>`,
   not a disabled button: `button:disabled` is 50 % opaque and would fade the value.
4. **O4 (every width):** both check-in rows become real buttons that open the diary form, >= 44 px tall. Keep "Günlüğümü doldur". When `disabled`,
   render the plain row without the "+". `.checkin-row:nth-of-type(3)` (`globals.css`) colours the evening icon by tag position; use a class.
5. **O5 (phone):** the whole entry row is one button that opens the edit form (`.sr-only` "Düzenle", visible chevron), no Edit / Delete line; plain row when offline or saving.
6. **O5 (every width):** add "Sil" to `EntryForm`, like `ExamForm`, only when editing a stored entry (not `fromTimer`). Reuse `removeEntry` (confirm
   and undo notice stay); close the modal only after a successful delete, keep it open on cancel or error.
7. **O6 (phone):** `LearningsCard` starts with "+ Ekle" (`aria-expanded`) instead of the form. Pencil opens the form filled in; a successful save
   or cancel closes it and returns focus to "+ Ekle"; a failed save keeps form and text. Desktop keeps the open form.
8. **O6 bug (every width):** the tag list uses the static `COURSES` (`LearningsCard.tsx:45,116`). List the user's unarchived courses plus an archived
   current tag. `learningTagName(tag, courses?)`: user's courses, then `COURSES`, then the tag; pass courses to all three `LearningText` users.
9. **D5 (every width):** in the My day date field hide the browser's calendar icon and keep ours (iOS Safari draws none). Tapping ours must still
   open the picker in Chrome (e.g. a transparent `::-webkit-calendar-picker-indicator` over it), and typing a date must still work.

## Done when
- `today-phone.smoke.mjs:20-21` expects the reading card in "Daha fazla"; replace that with: no `.reading-card`, the reading box opens the reading
  form. Every other existing assertion stays; unit and desktop smoke tests pass unchanged.
- New tests: sleep box toggle, rating keeps it open; row tap opens edit; form delete, cancel, undo; check-in row opens the diary; offline rows
  are not buttons; a custom course is in the tag list and its name shows on all three learning cards.
- `npm test`, `npm run build`, `npm run test:smoke` pass; REPORT gives the first bundle size next to 247.98 kB gzip.
- Browser check is part of this task: `/onizleme` at 375x812, 360x740, 1280. With 4 entries and a timer 360x740 is under 3 screens (was 3.27);
  touch targets >= 44 px, text >= 12 px, no sideways overflow; desktop differs only by steps 4, 6, 8, 9.
