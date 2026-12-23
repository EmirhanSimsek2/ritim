# Task: Phone UI, the rest of the audit (menu, Focus, Notes, Projects, Settings)  Branch: feat/phone-nav (from main)  Planner: Claude Code

## Goal
Finish the phone audit: O2, O3, O9, D2 (menu, + Kıvılcım), O10 (Focus), O11 (Notes, Projects), O7 (Settings), O8 (project card), D1 (nested scroll),
D4 (wasted space). Less on screen at once; no feature, tab, setting or data is removed. Desktop (> 760 px) looks and works as before.

## Scope
- Phone-only structure uses `usePhoneViewport()` (`src/lib/device.ts`); it is false in static renders, so existing tests stay as they are. Phone-only
  looks use `max-width: 720px` or a class set by that hook. Palette variables only. Tap targets >= 44 px, text >= 12 px, inputs >= 16 px font.
- Do not touch: tab ids, `NAV_DEFS` order, `nav-prefs.ts`, Worker, migrations, My day layout. No new package, no deploy, no push.

## Steps
1. **Menu (O2, O3, D2):** `nav.ts`, `TrackerNav.tsx`, `TrackerModal.tsx`, `workspace.css`, `palettes.css`. Bottom bar: Günüm, Plan, Odak, Notlar, Diğer
   (`goals` replaces `notes` in `SECONDARY_TABS`); short labels on phones, full `aria-label`. "Diğer" is active on a secondary tab; the open tab is
   marked in the menu (`aria-current`, not colour alone); a separator before "Hesap ve ayarlar". <= 480 px: the top bar shows the tab name.
2. **+ Kıvılcım (O9):** `QuickCapture.tsx`, `quick-capture.css`, `mobile-viewport.ts`. <= 720 px: 48 px icon-only circle, hidden while `.main` scrolls
   down, back on scroll up, near the top, at the end, on focus and on a tab change; never hidden while its menu is open. Pure tested decision function.
3. **Focus (O10):** `FocusView.tsx`, own CSS. Smaller timer on phones; topic and method under "Ayrıntı ekle" (closed). "Başlat" is above the bottom
   bar at 375x812 and 360x740 without scrolling. The fields stay mounted: `useTimerActions.ts:37` reads them from the form.
4. **Notes (O11):** `src/notes/NotesView.tsx`, own CSS. On phones no `SpaceRail`; one space picker (`SpaceFilterMenu`), and priority and linked
   project behind one "Filtrele" button that shows how many are active. Active filters stay visible and removable.
5. **Projects (O11):** `src/projects/ProjectsView.tsx`, own CSS. On phones the create form opens from a "Yeni proje" button (a failed save keeps the text
   and the form), kind filters sit behind one button. View tabs stay.
6. **Settings (O7):** `SettingsView.tsx`, own CSS. On phones four groups (Görünüm, Bildirimler, Bağlantılar, Veri ve hesap), Theme Studio collapsed.
   A sync error must be visible as soon as Settings opens, because the top bar status leads here.
7. **Project card (O8):** `active-projects.css`, `ActiveProjectsCard.tsx`. Phones: step check and project name have a 44 px tap area, the box still
   looks small, and neighbouring targets do not overlap.
8. **D1, D4 (optional, see REPORT):** no scroll area inside the page scroll in Day plan on phones (`timeline.css`), if the timeline stays usable. Footer slogan hidden on phones;
   the refresh button moves out of the phone top bar only if refresh stays reachable.

## Done when
- New unit tests per step and smoke tests at width 375 (`phone-nav`, and one per changed screen where state matters). Existing tests pass unchanged.
- `npm test`, `npm run build`, `npm run test:smoke` pass; REPORT gives the first bundle size next to 248.78 kB gzip.
- Browser check is part of this task: `/onizleme` at 375x812 and 360x740 (TR and EN, light and dark) and at 1280. No sideways overflow.
