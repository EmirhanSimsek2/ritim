# Status — Ritim

- **Version:** 3.1.0 · **Branch:** `main` · **Last updated:** 2026-12-29
- History: `git log`. Full logs (Turkish, not translated): `docs/archive/PROJE_DURUMU_ARSIV.md`, `docs/archive/TASKS_ARSIV.md`.

## Summary
Ritim (repo/package name `ritim`): React 19 + TypeScript + Vite 8 SPA, Cloudflare Worker (`worker/`) + D1 (`migrations/`,
latest `0016`) + R2 media. **Live with real personal data.** Features: daily tracking, plan, focus, habits, courses &
calendar, goals (duration + milestone goals), Notes & Ideas (TipTap), voice notes, inventory, projects, offline PWA,
TR/EN, Remote MCP (+ OAuth), push notifications, AGÜ mail suggestions, Windows Quick Note helper ("Kıvılcım" / Spark).

## Critical context
- State: `GET/PUT /api/state`, diff patch (`src/lib/patch.ts`, max 35 records), revision lock → HTTP 409.
- Validation: Zod schemas in `src/lib/*.ts`, shared by client and Worker. Worker tests use `tests/helpers/sqlite-d1.mjs`
  (real migrations + `maxQueries` budget) and in-memory R2.
- Baseline: 902 unit tests + 22 smoke tests (run in CI), measured 2026-12-19 on `feat/event-reminders`.
  First bundle 243.62 kB gzip (2026-12-19; 242.66 kB on `main` before event reminders, the delta is i18n strings) (`NoteEditor` 149.05 kB, `ProjectsView` 10.35 kB, `SyllabusPanel` 5.27 kB gzip, all lazy).
- Navigation: `src/Tracker.tsx` `NAV_ITEMS`. Preview without login: `/onizleme` → `src/lib/demo.ts`.
- Theme: `src/palettes.css`, 7 palettes × light/dark, colors only via CSS variables. UI style is Glass only
  (`data-style="glass"` fixed, `src/glass.css`; Classic removed in v3.1, old `ritim-style` key is ignored and deleted).
- Single source of truth for Project ↔ Note space link: `Project.spaceId` (1:1, `linkProjectToSpace`).
- Appearance prefs sync to the account (`src/lib/appearance-sync.ts`, `stateSchema.appearance`); localStorage stays the
  source for first paint (`public/theme.js`).
- Naming: display name is **Ritim** again (was PID 2026-12-06 → 2026-12-12, `r.` mark restored), Quick Note is **Kıvılcım** (EN **Spark**). Internal `ritim-*` storage keys, package
  name, Worker name, backup file names and the desktop helper's mutex/Run key (`RitimQuickNote`) intentionally unchanged.
- Deploy order rule: apply a new migration to remote D1 **before** deploying the Worker (user runs both; see
  `docs/DEPLOY.md`). Always take an SQL backup first (`C:\Projects\Bireysel\ritim-yedekler\`).

## Live deployment
- Current: **Version `c96a9241-9bd6-4179-a6ec-c94fe6b5682b`** (2026-12-29, `claude/announcement-criticals` at `f7beb72`: announcement criticals K1–K5; migration `0016`).
- Rollback target: `2eebd9c8-fd11-4a5b-946b-b55a9cf77b9f` (safe: `0016` only adds columns). Backup: `ritim-yedek-DUYURU-KRITIKLERI-ONCESI-2026-12-29.sql`.
- Rolling back to before `20174af0` (Project & Focus Hub) breaks config saves for `parked`/`idea` projects: export a JSON
  backup (Settings → Download my data) first.

## Next target
**Mail / calendar / notification audit (2026-12-29), packages in order:** 1 criticals K1–K5: live as `c96a9241`, UI steps in
`docs/handoff/REPORT.md`. Next is 2 "right course, right date": one dropped/ignored-course filter for the announcement scan,
digest and reminders (today only grade pushes use it); a date range must not remind on its first day as if it were the exam;
one card when Canvas sends the same announcement by mail; whole-word course matching ("Physics II" → "Physics I"); "4-8 Ocak"
ranges; do not override an AI null date/course. Then 3 push reliability (retry and log failed pushes, TTL per push, renew lost
subscriptions, digest catch-up), 4 UI (one main button per kind, cross only the cancelled day, refresh on focus, hourly scan),
5 ICS calendar feed and splitting `mail-suggestions.ts`.

**Confirm the 2026-12-24 audit fixes on live** (`299f8b24`, branch `claude/audit-fixes-rebased`, merged to `main` as `ee1f4dc`): UI steps in
`docs/handoff/REPORT.md`.

**Huawei Band 11 sleep sync** (live as `4219c707`): band → Huawei Health → Apple Health → iOS Shortcut → `/api/sleep-sync`. The
first night synced on 2026-12-23, and its stages match Huawei Health and Apple Health exactly. Unverified: whether Huawei
Health syncs in the background, without being opened. Ideas next: weekly sleep trend,
sleep heart rate, steps → habit.

**Timed event reminders** (live as `f983e921`, merged to `main` as `87b102b`): per-minute cron `* * * * *`
(`worker/event-reminders.ts`, `src/lib/event-reminders.ts`), migration `0015_event_reminders.sql` (prefs JSON column,
`reminder_cache` queue row, `notification_sent_log(sent_at)` index), Settings › Bildirimler › *Etkinlik hatırlatmaları*,
optional exam time/kind in the exam form. Both `0015` migrations are already applied remote. User step:
add a test exam ~70 min ahead with a time and check the 1 h push arrives up to 1 min early.

**Canvas files + scanned PDF OCR fallback** (live as `9483afdd`, merged to `main` as `f872982`, no migration):
`list_canvas_files` / `read_canvas_file` (`worker/mcp-canvas-files.ts`, `worker/canvas-files.ts`, `worker/pptx-text.ts`,
`worker/pdf-images.ts`, `worker/canvas-ocr.ts`; reports `docs/archive/CANVAS_DOSYALAR_RAPOR.md`, `docs/archive/CANVAS_OCR_RAPOR.md`).
Verified live 2026-12-16 on MATH165: typed PDFs return text; `Week_10.pdf` (`72787`, DCT JPEG scans) returns page images
at 0 neurons with default `ocr:'auto'`; `Week_11_part_a.pdf` (`77082`, CCITTFaxDecode) reports `unsupported_filter`.
Open follow-ups are under "Open questions / risks".

**Syllabus MCP write tools** (live as `8cdd64fe`, no migration): `update_syllabus_week`, `update_syllabus_course`,
`delete_syllabus_item` in `worker/mcp-syllabus-write.ts`. After deploy, reconnect the claude.ai connector so the new
tools appear.

**Course syllabus ("İzlence")** (live as `4eacfa1b`): `TrackerState.syllabi` (`src/lib/syllabus-schema.ts`,
`src/lib/syllabus.ts`, `src/lib/syllabus-parse.ts`, `src/grades/SyllabusPanel.tsx`, `worker/mcp-syllabus.ts`
`get_syllabus` read-only MCP tool). User steps: enter syllabi in Not durumu › İzlence, then check `get_syllabus` in the
claude.ai connector.

**Canvas/mail weekday fix** (live as `4eacfa1b`): the AI summary said
"18 Aralık 2026 Cumartesi" for a Friday quiz; `src/lib/weekday-text.ts` now recomputes weekday names next to explicit
dates before a suggestion is stored or pushed (`worker/mail-ingest.ts`). Cards already stored keep their old text.

**Morning digest + Canvas announcement scan** (live as `5c816cae`). User steps left: Settings › Bildirimler ›
*Özeti şimdi gönder* (not sent by the agent: needs a session) → check the 07:00 digest next morning → turn Duet off.

**Academic status + academic calendar** (live as `46fde6ec`; `src/academic/`, `src/lib/academic*.ts`, `worker/mcp-academic.ts`, no
migration): user pastes transcript / curriculum-form text into the importer on live, checks the summary matches (no
mismatch warning), loads the AGÜ 2026–27 calendar and runs "Set terms from calendar". Open: make-up day mapping and the
28 Oct half-day start time (13:00, unconfirmed) — set them in the calendar card once announced; letter points for
A, B, C, D unconfirmed.

**Grades tab** (live as `e52a158b`, commit `4cfe9c5`): `src/grades/`, `src/lib/grades*.ts`, `worker/canvas-grades.ts`,
`/api/canvas/grades`, MCP `get_grades`. No migration. Untested against real Canvas: open the tab on live and check the
auto component mapping. MATH 207 seed weights are unconfirmed (flagged in the UI).

Pending **user** steps:
0. Read-only Canvas MCP tools (`worker/mcp-canvas.ts`, `CANVAS_TOKEN` secret, `CANVAS_BASE_URL` var in `wrangler.jsonc`)
   are live; `list_canvas_announcements` and `list_canvas_upcoming` returned real AGÜ data on 2026-12-12 (claude.ai connector).
   MCP habit / daily-record tools (`worker/mcp-habits.ts`) are live: verify in the claude.ai connector
   `…workers.dev/mcp` (`list_habits`, `log_habit`, `add_daily_entry`, `append_day_note`) (committed as `d3bcc70`, not pushed).
1. Phase 8 (v3.1) approval: run `npm run install:app` on the real machine (Edge app mode shortcut; verify taskbar
   grouping and push while the window is closed).
2. Install the new AGÜ Apps Script: Settings › AGÜ Mail → create new key → replace code on script.google.com → revoke old key.
3. Phase 7 approval: try inbox triage, the backup row in Settings and the sync card on live.
4. Kıvılcım **Focus window** (live as `52c553b4`): after `npm run install:desktop`; press
   Win+Alt+O, sign in once in that window if asked, check tray › *Odak penceresi hep üstte* toggles live.

## Open items (from the old task queue)
- [ ] Phase 7 stage approval — live check of triage, backup row and sync card.
- [ ] Phase 8 stage approval — gates green, deployed (`ff88404f` and later); waiting for user approval and `install:app`.
- Deferred by user: Package 5 (wristband / sleep).

## Open questions / risks
- **Event reminders (untested live):** a missed Cloudflare cron tick skips that minute's reminders (no late catch-up,
  by the user's "never late" rule). Push encryption costs ~1.7 ms per subscribed device (Node measurement), so a due
  tick with many devices (≥5) may exceed the Free 10 ms CPU limit; the idle tick is one D1 statement and a queue
  rebuild ~1 ms (45 KB config). Canvas submission state is up to 30 min old (grades cache), so a just-submitted
  assignment can still be reminded.
- **Flaky test (pre-existing):** `NotesView: geçici hatada başarısız medya silmesi …` in
  `tests/notes-projects-hardening.test.mjs` fails in full `npm test` runs on `main` too (2 of 3 runs on 2026-12-19,
  passes alone): it checks the outbox after a fixed 40 ms sleep instead of polling.
- **Canvas CCITT/JBIG2 scans (e.g. MATH165 `Week_11_part_a.pdf`):** `read_canvas_file` cannot return these pages
  (`unsupported_filter`). A CCITT G4 → PNG decoder is possible but its CPU cost on Workers Free (10 ms) is unmeasured;
  build it only if such files turn out to be common, behind a per-page CPU benchmark (or on Workers Paid). Workaround:
  download the PDF and upload it to Claude directly.
- **Canvas `ocr:'text'` (moondream) returns `empty_response`:** live call on `Week_10.pdf` page 1 completed but yielded
  no text (200 neurons spent). Left as an explicit experimental mode; diagnose with `npx wrangler tail` (logs response
  keys only) if it is ever needed. Default `auto` → page images works and costs 0 neurons.
- **Morning digest / Canvas scan (untested live):** Workers Free allows 10 ms CPU per cron run; the scan (Canvas JSON +
  push encryption) was not measured on Cloudflare. One AI JSON object per announcement: an announcement with two dated
  events yields one card. Canvas → Ritim course mapping is by gradebook link, code or name: `ENGLISH I-S9` does not map
  to `English 101` unless the Grades tab links it (cards then have no course until accepted).
- **Focus window prewarm:** the helper keeps the Edge window loaded and hidden (~370 MB private memory, measured
  2026-12-12; tray *Odak penceresini hazır tut* turns it off). Edge leaves a never-painted hidden window blank when shown
  with `SW_SHOW`, so the helper shows it via minimise → restore (content in ~60 ms). Long hidden periods untested.
  Never pass `--window-size` to that launch: Edge applies it to every window of the browser process (the main Ritim
  window opened small). Edge did not restore a custom main-window size from `app_window_placement` in tests (opens at
  its default ~945×1012).
- **Focus window (Win+Alt+O):** helper finds the Edge window by its title `Ritim Odak` (`src/lib/focus-window.ts` ↔
  `quicknote.c`); untested on the real machine. If Edge appends a suffix other than `" …"`, or reuses the main Ritim
  app window instead of opening a new one, matching/launch needs adjusting. Win+Alt+O may clash with another app (tray balloon says so).
  Win+Alt+F (first default) is grabbed by the Windows shell for Feedback Hub even though `RegisterHotKey` succeeds.
- **Kıvılcım `Ctrl+Tab`:** Chrome/Edge reserve it for tab switching in normal tabs; untested in Edge app mode. If it does
  not reach the page, pick another shortcut (e.g. `Alt+]` / `Alt+[`; `Alt+→` clashes with browser Forward). Chips and
  menu always work.
- **HKCU Run key:** on this PC only `RitimQuickNote` remains under `HKCU\...\CurrentVersion\Run`; earlier helper installs
  probably removed other apps' startup entries (fixed since). No backup; affected apps must re-enable "start with Windows".
- **iOS Safari** "Save & take another": programmatic camera `click()` after an async upload may be blocked (user activation
  expired); untested on a real iPhone.
- **Custom theme:** if only `bg` is set and `paper` left empty, card text contrast cannot be computed (presets set both).
- **Gemini model deprecations:** current model `gemini-3.6-flash` (`src/lib/transcribe.ts` `GEMINI_MODEL`); watch
  `aistudio.google.com/docs/deprecations`. Link/PDF/photo recognition not tested with a real Gemini key; bot-protected
  stores may not open.
- **Manual desktop shortcut:** after the rename back to Ritim, re-run `npm run install:app` (renames `PID.lnk` → `Ritim.lnk`, new
  `ritim.ico`) and rebuild/reinstall the Kıvılcım helper (`npm run build:desktop`, `npm run install:desktop`).

## Deferred review notes (user decision 2026-12-05: "not now")
- `src/main.tsx`: on 401 only `state-cache` is cleared; keeping local note/inventory data (outbox protection) should be documented.
- First bundle is dominated by react-dom after lazy tabs; further splitting has limited payoff.
