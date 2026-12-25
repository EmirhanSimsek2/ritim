# Status — Ritim

- **Version:** 3.1.0 · **Branch:** `main` · **Last updated:** 2026-12-25
- History: `git log`. Full logs (Turkish, not translated): `docs/archive/PROJE_DURUMU_ARSIV.md`, `docs/archive/TASKS_ARSIV.md`.

## Summary
Ritim (repo/package name `ritim`): React 19 + TypeScript + Vite 8 SPA, Cloudflare Worker (`worker/`) + D1 (`migrations/`,
latest `0014`) + R2 media. **Live with real personal data.** Features: daily tracking, plan, focus, habits, courses &
calendar, goals (duration + milestone goals), Notes & Ideas (TipTap), voice notes, inventory, projects, offline PWA,
TR/EN, Remote MCP (+ OAuth), push notifications, AGÜ mail suggestions, Windows Quick Note helper ("Kıvılcım" / Spark).

## Critical context
- State: `GET/PUT /api/state`, diff patch (`src/lib/patch.ts`, max 35 records), revision lock → HTTP 409.
- Validation: Zod schemas in `src/lib/*.ts`, shared by client and Worker. Worker tests use `tests/helpers/sqlite-d1.mjs`
  (real migrations + `maxQueries` budget) and in-memory R2.
- Baseline (Node 24): 925 unit tests (1 HKCU registry test skipped outside Windows) + 22 smoke tests (run in CI).
  First bundle 261.02 kB gzip (zod 4 added 13 kB; the rest is mostly react-dom).
- Navigation: `src/tracker/nav.ts` (`NAV_DEFS`, `menuItems`); the user picks the main tabs (`src/lib/nav-prefs.ts`), the rest is under "Diğer". Preview without login: `/onizleme` → `src/lib/demo.ts`.
- Theme: `src/palettes.css`, 7 palettes × light/dark, colors only via CSS variables. UI style is Glass only
  (`data-style="glass"` fixed, `src/glass.css`; Classic removed in v3.1, old `ritim-style` key is ignored and deleted).
- Single source of truth for Project ↔ Note space link: `Project.spaceId` (1:1, `linkProjectToSpace`).
- Appearance prefs sync to the account (`src/lib/appearance-sync.ts`, `stateSchema.appearance`); localStorage stays the
  source for first paint (`public/theme.js`).
- Naming: display name is **Ritim** again (was PID 2026-12-06 → 2026-12-12, `r.` mark restored), Quick Note is **Kıvılcım** (EN **Spark**). Internal `ritim-*` storage keys, package
  name, Worker name, backup file names and the desktop helper's mutex/Run key (`RitimQuickNote`) intentionally unchanged.
- Deploy order rule: apply a new migration to remote D1 **before** deploying the Worker (user runs both; see
  `docs/DEPLOY.md`). Always take an SQL backup first (`C:\Projects\ritim-yedekler\`).

## Live deployment
- Current: **Version `5aebc71a-3b87-4026-89b7-f75e9d8f67d2`** (2026-12-22, `main` at `6971d01`: first audit batch — note conflicts, worker error logging, MCP delete scope; no migration).
- Rollback target: `0b7b9864-0505-487f-a6c1-536a78d22dfe`. Backup: `ritim-yedek-DENETIM-ONCESI-2026-12-22.sql`.
- Rolling back to before `20174af0` (Project & Focus Hub) breaks config saves for `parked`/`idea` projects: export a JSON
  backup (Settings → Download my data) first.

## Next target
**Deploy the 2026-12-24 audit fixes** (branch `claude/funny-cerf-t3gx8y`, no migration; details in `docs/handoff/REPORT.md`):
SQL backup → add `CANVAS_IGNORED_COURSES` to the local `wrangler.jsonc` → deploy → check the UI steps in the report.

Live but never confirmed by the user:
- Syllabus: enter syllabi in Not durumu › İzlence, reconnect the claude.ai connector, then try `get_syllabus`.
- Morning digest: Settings › Bildirimler › *Özeti şimdi gönder*, then check the 07:00 digest and turn Duet off.
- Academic status: paste the transcript / curriculum form, check the summary, load the AGÜ 2026–27 calendar, run "Set terms
  from calendar". Unconfirmed: make-up day mapping, 28 Oct half-day start (13:00), points for A, B, C, D.
- Grades tab: check the automatic component mapping on live. MATH 207 weights are unconfirmed (flagged in the UI).

Pending **user** steps:
0. Read-only Canvas MCP tools (`worker/mcp-canvas.ts`, `CANVAS_TOKEN` secret, `CANVAS_BASE_URL` var in `wrangler.jsonc`)
   are live; `list_canvas_announcements` and `list_canvas_upcoming` returned real AGÜ data on 2026-12-12 (claude.ai connector).
   MCP habit / daily-record tools (`worker/mcp-habits.ts`) are live: verify in the claude.ai connector
   `…workers.dev/mcp` (`list_habits`, `log_habit`, `add_daily_entry`, `append_day_note`) .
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
- **`GET /api/state?revision=N`** skips the full payload when nothing changed; CPU time on Workers Free was not measured on live.
- **Cron:** `worker/index.ts` still accepts the old `* * * * *` / `30 * * * *` schedules; remove those branches once the
  live schedule is confirmed to match `wrangler.example.jsonc`.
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
