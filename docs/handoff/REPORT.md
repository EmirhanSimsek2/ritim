# Report: Phone UI, the rest of the audit  Branch: feat/phone-nav  Commit: 28dcaf9  Implementer: Claude Code (4 subagents, reviewed by the parent)

## Özet
Telefon denetiminin kalan maddeleri yapıldı: alt menü ve + Kıvılcım (O2, O3, O9, D2), Odaklan (O10), Notlar ve Projeler (O11), Ayarlar (O7),
proje kartı (O8). D4 kısmen yapıldı, D1 bilerek yapılmadı. Masaüstü aynı kaldı; hiçbir özellik, sekme veya ayar kaldırılmadı.

## Changed
- `src/tracker/{nav.ts,TrackerNav.tsx,TrackerModal.tsx}`, `src/Tracker.tsx`, `workspace.css`, `palettes.css` — bar order, short labels, active "More", open tab
  marked in the menu, settings separator, tab name in the top bar, sync text collapses to its icon when all is saved, no footer slogan on phones.
- `src/components/QuickCapture.tsx`, `src/lib/mobile-viewport.ts`, `quick-capture.css` — 48 px button; `nextScrollHide` / `watchShellScroll`.
- `src/components/FocusView.tsx`, `src/focus-phone.css` — 52 px timer, topic and method in a closed but mounted `<details>`.
- `src/notes/{NotesView,PhoneNoteFilters,SpaceFilterMenu}.tsx`, `src/notes-phone.css` — no space strip on phones, "Filtrele" button; the picker's
  accessible name now includes the chosen space (desktop too).
- `src/projects/{ProjectsView,ProjectsPhoneBar}.tsx`, `src/projects-phone.css` — create form and kind filters behind buttons.
- `src/components/{SettingsView,SettingsGroup}.tsx`, `src/settings-phone.css` — sync card on top, four groups, cards load on first open.
- `src/active-projects.css` — 44 px tap areas. `src/i18n/{tr,en}/{shell,today,notes,projects,settings}.ts` — new strings.

## Verification
- `npm test` 963 pass, 0 fail. `npm run test:smoke` 29 pass, 0 fail (5 new). `npx tsc --noEmit` clean; `npm run build` pass (`npx vite build` after the last CSS edits).
- First bundle 249.87 kB gzip (was 248.78), first CSS 21.38 kB (was 20.96).
- Browser, `/onizleme` (desktop Chromium, emulated size): 375x812 TR dark, 360x740 EN light and TR light, 1280x800 TR light. No sideways page overflow on any tab.
  Screens at 375x812, before → after: Settings 5.62 → 1.31, Focus 1.89 → 1.46, Projects 1.80 → 1.61, Notes 1.66 → 1.57.
  Without the demo banner "Start" ends at 532 px at 360x740; the bar starts at 670 px. Project card tap areas hit-tested at ±21 px.

## Senin deneyeceklerin
- Telefonda aşağı kaydır: + Kıvılcım gizlenmeli, yukarı kaydırınca dönmeli.
- Odaklan: "Ayrıntı ekle"yi açmadan başlat, bitirince kayıt formunda konu boş olmalı.
- Ayarlar: Bağlantılar'ı aç; kartlar yüklenmeli. Notlar: alan seç, Filtrele ile öncelik seç, etiketten kaldır.

## Risks / open questions
- Not tried on a real iPhone (touch, safe area, keyboard).
- D1 not done: a full-height timeline opened at 00:00 on phones, made the page about 630 px longer and scrolled the jump buttons away.
- D4: the refresh button stays in the phone top bar, because records do not reload when the app comes back to the front. The 84 px footer
  space stays, because `tests/mobile-modal-layout.test.mjs` pins it.
- Theme Studio light dots (24-34 px) and the Day plan date input (34 px) are still below 44 px.

## Next step
Try it on the phone, then review with `/incele` if wanted.
