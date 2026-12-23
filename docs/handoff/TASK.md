# Task: Desktop and tablet UI, the whole audit (K1-K3, O1-O12, D1-D8)  Branch: feat/desktop-tablet-ui (from main)  Planner: Claude Code

## Goal
Fix all 23 findings of the 2026-12-23 desktop/tablet audit. Less on screen, wide screens used, tablets touchable. No feature, tab, setting or data is removed.
The phone UI (`usePhoneViewport()`, <= 760 px) looks and works as before, except the 721-760 px top menu (step 1) and bug fixes that are not layout.

## Scope
- New layout rules: `min-width: 761px` (menu: 721px). Touch rules: `(pointer: coarse) and (min-width: 761px) and (min-height: 521px)`. Palette variables only.
- Subagents: wave 1 = steps 1-4 in parallel, wave 2 = step 5 alone after they are merged. An agent edits only the files its step names, their tests, new files and
  its i18n domain files (tr + en). A needed change in another step's file goes to the parent. Only the parent uses the browser and runs the full checks.
- Tests that pin the old desktop layout (`settings-`, `projects-`, `notes-`, `today-`, `focus-phone.test.mjs`) may be rewritten for the new one: same strictness, listed in REPORT, none deleted.
- Do not touch: tab ids, Worker, migrations, stored data shapes, phone bottom bar and "Diğer" menu. No new package, no deploy, no push.

## Steps
1. **Shell** (`TrackerNav.tsx`, `nav.ts`, `Tracker.tsx`, `TrackerModal.tsx`, `useModalFocusTrap.ts`, `useQuickCapture.ts`, `CommandPalette.tsx`, `QuickCapture.tsx`, entry/exam forms, `glass.css`, `workspace.css`, `quick-capture.css`; i18n `shell`, `today-forms`)
   - K1: menu and bell/sync pill share one row and never overlap (`glass.css:110-172`; today Settings is covered at 768 on all tabs). One "Okul" item for courses/grades/academic (reopens the last one; the hub row switches), no "ATÖLYE" label, no Refresh in the bar (30 s polling; Settings keeps it).
   - O1: show every tab name where all fit; below that a button opens a list with names (reuse the "Diğer" dialog). D7: at 721-1100 hide the sync text only for `.sync-ok`.
   - O11: visible search button for the palette; add "Kayıt ekle" and "Odağı başlat"; drop the wrong "Yakında" badge (`CommandPalette.tsx:165`). O9: the selected palette row scrolls into view; the Kıvılcım menu focuses its first item.
   - O9/O10: with a fine pointer, forms focus their first field, not Close. Escape or a backdrop click on a changed form asks first; unchanged forms close at once.
   - D2: page content is not readable behind the brand when scrolled (1101-1400 px). D5: the open tab is kept in the URL (`?bolum=`), so reload and Back work; existing `?bolum=` links and `/onizleme` still work. D8: footer shows only the version.
2. **Daily** (`TodayView.tsx` and its cards, `today.css`, `Timeline.tsx`, `timeline.css`, `FocusView.tsx`, `Habits.tsx`, `habits.css`, new CSS; i18n `today`, `habits-goals`; override `.stats-grid`/`.dashboard-grid` here, not in `workspace.css`)
   - K3: >= 1101 two columns (records, chart, learnings | mood, sleep, horizon, projects, low stock); 900-1100 four stat boxes and the two-column grid; 761-899 the merged boxes phones use. Reading and mood have one entry point each.
   - O3: "Başlat" is visible without scrolling at 1280x800 and 1024x768 (today its bottom is at 842 and 788 px without the demo banner); topic/method under "Ayrıntı ekle", fields stay mounted; the side column shows today's planned blocks.
   - O5: >= 1101 agenda and timeline side by side; timeline height follows the window. D1: blocks under 60 min use the one-line form, so the time is not cut (`Timeline.tsx:1453`). O9: block focus ring fully visible; `Timeline`/`Habits` dialogs focus the first field.
3. **Workshop** (`src/notes/*`, `src/projects/*`, `src/inventory/*` and their CSS; i18n `notes`, `projects`, `inventory`)
   - K2: >= 961 the list scrolls in its own pane and the open note stays in view (`notes.css:370`; today the panel ends up at y -517); 761-960 opening scrolls to the top, back restores the list position. Same for Projects.
   - D3: 16 px panel padding (`note-detail.css:4` loses to `glass.css`), long titles wrap. D4: drop `SpaceRail`, keep the named space menu with its manage action. O6: the card "⋯" is always visible without hover (`note-gestures.css:83`).
   - O4: steps directly under the title, rare fields in "Ayrıntılar", first active project preselected (>= 961), create form behind "+ Yeni proje", kind filters behind one button. O5: Inventory in two columns from 1100 px.
4. **School and Settings** (`CoursesView.tsx`, `WeeklyScheduleModal.tsx`, `CoursePhotosSection.tsx`, `src/grades/*`, `src/academic/*`, `SettingsView.tsx`, `SettingsGroup.tsx`, `ThemeStudio.tsx`, their CSS; i18n `academics`, `academic-status`, `settings`)
   - O2: the four phone groups on desktop too, sync card first, Theme Studio closed; Appearance starts open.
   - O8: Academic: only the current term open, 8 px rows. Grades: summary table first, course details on demand. Syllabus: one row per week from 900 px, sticky Save while changed, opens at the current week; reachable from the school hub row.
   - O12: undo notice after deleting a grade, calendar event or schedule slot; a lecture photo asks first, because the server deletes it for good. O9: ring visible on the schedule button (`courses-schedule.css:27`).
   - Weekly schedule inline on Courses from 1100 px, dialog kept for editing. D6: remove `opacity` on past exams (`courses-schedule.css:765`). D8: "Dönemi düzenle" moves to the calendar card, the import note goes.
5. **Cross-cutting, after 1-4** (`globals.css`, `glass.css:148`, any section CSS): O7: text >= 12 px and inputs >= 14 px at every width, no shrink rules at <= 1190 (`globals.css:5-6`, `habits.css:3`). O6: 44 px touch targets on tablets, small-looking boxes get a larger hit area without overlap. O5: page width 1480 px from 1600 px up, prose <= 72ch.

## Done when
- New unit tests per step; smoke tests at 768 and 1280 for the menu, My day and Settings. `npm test`, `npm run build`, `npm run test:smoke` pass; REPORT gives the first bundle next to 249.86 kB gzip.
- Browser check is part of this task (`ritim-preview-5175`, `/onizleme`): 721, 768x1024, 820x1180, 1024x768, 1101, 1180x820, 1280x800, 1440x900, 1920x1080; TR and EN, light and dark. No sideways overflow. The menu never overlaps with Alışkanlıklar on and the longest sync text ("Sunucuya ulaşılamıyor").
- REPORT compares page length in screens with today: My day 3.65 (768x1024), 4.76 (1024x768), 4.08 (1280x800); Settings 3.65 / 3.25 (1280x800); Academic 7.41 and Grades 5.75 (1280x800, sample data loaded). Phones at 375x812: unchanged.
