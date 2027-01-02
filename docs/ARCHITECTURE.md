# Architecture

Ritim is a single-owner full-stack web application deployed as static React assets paired with a Cloudflare Worker API backed by Cloudflare D1 (SQLite).

## System Overview

```text
React 19 + TypeScript SPA (dist/)
   │
   │  JSON patches, chunked backup import, cookie auth (/api/*)
   ▼
Cloudflare Worker (worker/index.ts, worker/import.ts)
   │
   │  Atomic D1 batches + shared Zod validation (src/lib/*.ts)
   ▼
Cloudflare D1 / SQLite (migrations/0001 … 0012)      Cloudflare R2 (MEDIA)
```

A native Windows helper (`desktop/quick-note/`) is a second, write-only client: it posts quick notes to `POST /api/quick-notes` with a bearer device token instead of the session cookie.

- **Frontend (`src/`)**: React 19, TypeScript, Vite, Lucide icons, and custom CSS themes (7 palettes with light/dark/system modes, the glass style and optional Theme Studio overrides, all applied pre-paint via `public/theme.js`).
- **Backend (`worker/`)**: Handles authentication (`/api/login`, `/api/logout`, `/api/session`), state sync (`GET/PUT /api/state`), and staged backup imports (`/api/import/*`). All non-`/api/*` routes fall back to the SPA `ASSETS` fetcher.
- **Database (`migrations/`)**: Stores configuration/revision metadata in `tracker_meta`, study/activity logs in `tracker_entries`, daily records (sleep, reading, mood/energy, planner blocks, plan moves, daily learnings) in `tracker_days`, habit logs in `tracker_habit_days`, sessions/rate-limits in `sessions` and `login_attempts`, and staged imports in `import_*` tables.

## Key Engineering Decisions

### 1. Diff-Based Patches & Optimistic Concurrency Control
Instead of overwriting the entire state blob on every edit, `getPatch()` (`src/lib/patch.ts`) computes a minimal diff (`config`, `entries`, `days`, `habitDays`) capped at 35 record mutations per request.

On `PUT /api/state`, the Worker assigns a `mutation` UUID and executes a single `env.DB.batch(...)`:
1. Increments `revision` in `tracker_meta` only if `revision = ?` matches the client's base revision, storing `last_mutation`.
2. Guards every subsequent `INSERT` / `UPDATE` / `DELETE` statement in the batch with `WHERE EXISTS (SELECT 1 FROM tracker_meta WHERE id='owner' AND last_mutation=?)`.
3. Returns HTTP `409` if `result[0].meta.changes === 0`, preventing silent overwrites across open tabs or devices.

### 2. Shared Validation & Future-Date Guards
Zod schemas in `src/lib/model.ts`, `src/lib/timeline.ts`, and `src/lib/patch.ts` run both on the client and inside the Worker. In addition to structural validation, `PUT /api/state` enforces domain invariants:
- Sleep intervals are validated with `getSleepError()`.
- Past goal periods in `goalHistory` are protected against retroactive mutation (`protectGoalHistory()`).
- Future dates (`date > today()`) accept only `planned` timeline blocks; study/activity entries, habit logs, daily journals, reading logs, and daily learnings on future dates are rejected with HTTP `400`.
- Additive day fields (`blocks`, `planMoves`, `learnings`) omitted by older open clients are preserved from D1 rather than cleared.

### 3. Chunked Backup Import Within Worker Limits
Restoring large JSON backups (`src/lib/import-backup.ts`, `src/lib/import-chunks.ts`, `worker/import.ts`) splits entries, days, and habit days by byte budget into staged `/api/import/*` requests (`import_jobs`, `import_entries`, `import_days`, `import_habit_days`). During final confirmation, `stagedSleepError()` pages through staged days within bounded payload sizes and query counts before atomically swapping the live tables.

### 4. Authentication & Security Headers
- Single-owner login uses a high-entropy key (`32–200` chars) compared via SHA-256 and a constant-time equality check against the `LOGIN_KEY_HASH` secret.
- Login attempts are rate-limited per IP in 15-minute buckets (`429` after 10 failed attempts).
- Sessions use `HttpOnly; SameSite=Strict` cookies (with `Secure` on HTTPS), paired with same-origin checks on state-mutating `/api/*` requests and strict CSP headers in `public/_headers`.

### 5. Notes, Inventory & Media (migrations `0003`–`0006`)
- **Notes** (`worker/notes.ts`, `src/notes/`, `src/lib/notes.ts`): `GET /api/notes?since=`, `GET /api/notes/:id/scene`, `PUT /api/notes/:id` and `DELETE /api/notes/:id`. Each note carries its own `version`; `PUT` updates with `WHERE version = ?` and returns `409` plus the server copy on mismatch (the same optimistic-locking idea as `/api/state`, but per record).
- **Inventory** (`worker/inventory.ts`, `src/inventory/`): component stock per item with the same per-record `version` locking; `0005` adds an import flag, backups include notes and inventory.
- **Media** (`worker/media.ts`): photos, PDFs and voice recordings live in R2 (`MEDIA` binding), metadata in D1. Uploads check a MIME allow-list, size limits and magic bytes; `GET` supports `Range` and sends `nosniff`. Without the binding the endpoints answer `503 media_unavailable` and text notes keep working.
- **Free-tier guard** (`worker/usage-budget.ts`, `0006_usage_counters.sql`): Cloudflare has no spend cap for R2/Workers AI, so every potentially billable call first reserves from a counter (9 GB storage, 500k class-A and 5M class-B ops per month, 8,000 AI neurons per day). A full budget rejects the request (`507`/`429`) without calling Cloudflare; deletes are never blocked.
- **Optional AI transcription** goes through the `AI` binding and the same budget.

### 6. Offline PWA
- **Service Worker** (`public/sw.js`, filled with the hashed asset list at build time): stale-while-revalidate for the app shell, `/api/*` is never cached, no forced `skipWaiting` (an "update ready" prompt instead).
- **IndexedDB** (`src/lib/local-db.ts`, database `ritim-local`): `state-cache`, `notes`, `scenes`, `media-blobs`, `outbox`. All access goes through a defensive `safe()` wrapper that falls back to memory when IndexedDB is unavailable; logout deletes the local database.
- **Sync** (`src/lib/sync.ts`, `outbox.ts`, `inventory-offline.ts`): notes, media and inventory are writable offline through an ordered outbox with backoff, flushed on `online`, every 30 s and at start-up; `409` opens the conflict flow. The existing tabs (day, planner, habits…) are read-only offline from the cached state, and `PUT /api/state` semantics are unchanged.
- **Quick capture**: manifest shortcuts `/?hizli=not|ses|cizim` (`public/manifest.webmanifest`); since v3 `cizim` falls back to a text note (the drawing editor was removed, legacy drawings stay as read-only previews).

### 7. Internationalisation (TR/EN)
Library-free: `src/i18n/tr.ts` is the source of keys, `src/i18n/en.ts` uses `satisfies Record<keyof typeof tr, string>` so a missing key fails compilation. The locale lives in `localStorage('ritim-locale')` and `<html lang>`; dates and numbers use `Intl`. Worker errors keep their Turkish `error` text and add a machine-readable `code` (e.g. `revision_conflict`, `session_expired`, `too_large`, `future_date`, `media_unavailable`) that the client translates when the UI is English. A test checks that both key sets match and that `en` has no Turkish characters.

### 8. Desktop Quick Note (migration `0007`)
- **Device tokens** (`worker/devices.ts`, `0007_device_tokens.sql`): `GET/POST /api/devices` and `DELETE /api/devices/:id` require the session; at most 10 devices (enforced inside the `INSERT … SELECT … WHERE COUNT < 10`). A token is 32 random bytes returned once; D1 stores only its SHA-256 hash.
- **Least privilege**: `POST /api/quick-notes` is the only route a token can reach, and it can only *add* an inbox note. It is checked before the session gate, keeps the same-origin check (the helper sends `Origin`), caps the body at 100 KB / 20,000 characters and is limited to 500 notes per UTC day via `usage_counters`.
- **Idempotency for offline retries**: the helper generates the note `id` (UUID v4); the insert is `ON CONFLICT DO NOTHING`, so a repeated id answers `200 duplicate` and never overwrites a note already edited in the app. `capturedAt` becomes `createdAt` (clamped to now), while `updatedAt` is server time so the app's `since` cursor still picks up notes that arrive late.
- **Shared builder**: `buildQuickTextNote` lives in `src/lib/notes.ts` and is used by both the in-app quick capture and the Worker, so desktop notes look exactly like in-app ones (title, `#tags`, `inbox`).
- **Helper** (`desktop/quick-note/quicknote.c`): single-file C/Win32 with no dependencies beyond system DLLs, chosen over Electron/.NET for a ~60 KB binary and ~3.5 MB working set while idle. `RegisterHotKey` + a tray icon; the popup is a DPI-aware tool window painted with GDI. Its colours come from `palette.gen.h`, generated from `src/palettes.css` by `scripts/gen-desktop-palette.mjs` (which reproduces the CSS cascade); a test fails if the header is stale.
- **No silent loss**: each note is written atomically (`.tmp` → flush → rename) to `%LOCALAPPDATA%\Ritim\outbox` before the window closes. A sender thread retries with backoff (5 s → 5 min), woken by `NotifyAddrChange` and resume from sleep: `2xx` deletes the file, `400/413` moves it to `failed\`, `401/403` pauses until re-pairing, anything else retries. The token is stored with DPAPI; autostart uses `HKCU\…\Run`, a named mutex keeps one instance.
- **Pairing code**: `ritim1|<origin>|<token>|<palette>|<theme>` (`src/lib/desktop-devices.ts`, mirrored in C); the origin must be HTTPS (or HTTP on localhost) so the token is never sent in clear text.

### 9. v3 modules (migrations `0008`–`0012`)
- **Dynamic academics** (`src/lib/academics.ts`): `courses`, `terms`, `scheduleSlots`, `scheduleWeekSkips` live in the tracker config; like `projects`, `projectWipLimit` and `planTemplates`, the Worker copies them from D1 when an older open client omits them from its patch (`worker/index.ts`).
- **Projects** (`src/lib/projects.ts`, `src/projects/`): WIP-limited focus hub stored in `state.projects`; no table of its own.
- **Scoped device tokens** (`0008`): `quick-note`, `mcp-read`, `mcp-append`, `mcp-delete`, `sleep-sync`, `mail-ingest`, `calendar-read`; every token route updates `last_used_at`, shown in Settings.
- **Remote MCP** (`worker/mcp.ts`, `worker/mcp-oauth.ts`, `0011`): Streamable HTTP at `/mcp`, read-only tools (`mcp-read`), tools that add and change records (`mcp-append`) and tools that delete them (`mcp-delete`, granted only through an unticked-by-default consent checkbox); OAuth 2.1 with PKCE S256 and dynamic client registration for claude.ai connectors.
  Habit / daily-record tools live in `worker/mcp-habits.ts` (`list_habits`, `get_habit_logs`, `get_daily_records`;
  append: `log_habit`, `add_daily_entry`, `append_day_note`). Appends accept today or yesterday (Europe/Istanbul; older
  days only with `allowPast`), replace an existing habit log only with `overwrite`, and go through the revision lock (`guardedRowWrite` in `worker/day-write.ts`).
  Edit tools change only the sent fields and validate with the app's schemas (`worker/mcp-edit.ts`: `editConfig` under the
  revision lock, `editVersionedRow` for notes / inventory): `worker/mcp-school.ts` (`update_exam`, `update_schedule_slot`,
  `save_course`, `save_grade`), `worker/mcp-projects.ts` (`save_project`, `list_goals`, `set_goals`, `save_milestone_goal`,
  `log_milestone`) and `worker/mcp-records.ts` (`update_note`, `update_inventory_item`, `update_daily_entry`, `update_day`,
  `save_habit`). `delete_record` (`worker/mcp-delete.ts`, `mcp-delete`, `userConfirmed: true`) removes one record and returns
  it; notes only move to the trash, courses can only be archived, a habit with logs can only be paused, and a project with
  stock taken from the inventory needs `returnParts`. Not writable over MCP: terms, transcript, calendar, app settings.
  Plan block tools live in `worker/mcp-plan.ts` (`list_plan_blocks`, `update_plan_block`, `delete_plan_block`): they run the
  app's own actions (`src/lib/plan-actions.ts`) through `guardedPlanWrite`, which writes one or two days under a single
  revision bump. Status is editable for today and the past 7 days, everything else only from today on. Blocks stored
  without an id get a stable derived one on read (`ensureBlockIds`), persisted by the next write of that day.
  `get_canvas_file_link` (`worker/canvas-file-link.ts`) hands out the original of any course file, because text
  extraction loses formulas and figures and rendering PDF pages does not fit Workers Free. The link
  (`/api/canvas-file/<expiry>-<fileId>-<courseId>-<HMAC>`) needs no login, opens that one file for 5 minutes, and is
  signed with a key derived from `CANVAS_TOKEN`; the Worker streams the bytes (max 100 MiB) as a plain download.
  Read-only Canvas LMS tools live in `worker/mcp-canvas.ts` (`list_canvas_courses`, `get_canvas_grades`,
  `list_canvas_upcoming`, `list_canvas_announcements`) and `worker/mcp-canvas-files.ts` (`list_canvas_files`,
  `read_canvas_file`, backed by `worker/canvas-files.ts` and `worker/pptx-text.ts`) over `worker/canvas-client.ts`:
  GET only, token from the `CANVAS_TOKEN` secret sent only to the `CANVAS_BASE_URL` origin (no foreign pagination
  links, no response bodies or URLs/verifiers in errors), at most 15 courses and 40 subrequests per call (Workers Free
  limit is 50). File downloads (`CanvasClient.download`) restrict the first hop to same-origin `/files/:id/download`
  paths (sent without `Authorization` first, single same-origin Bearer retry on 401/403), follow up to 3 HTTPS-only
  redirects without ever sending the token on subsequent hops, and enforce streaming byte caps (10 MiB for
  PDF/Office/PPTX, 2 MiB for text/HTML). PDF/Office files convert via Workers AI `toMarkdown`, while PPTX slides and
  speaker notes are extracted with a bounded native `DecompressionStream('deflate-raw')` ZIP/XML reader. For scanned
  PDFs whose `toMarkdown` pages are near-empty (< 40 non-whitespace chars), `read_canvas_file` triggers a zero-render
  OCR fallback (`worker/pdf-images.ts`, `worker/canvas-ocr.ts`): it extracts embedded `/DCTDecode` JPEG (and 8-bit
  `/FlateDecode` Gray/RGB → PNG) page XObjects from the already-downloaded bytes (max 4 MiB/image, max 60 pages walked;
  vector-only pages report `no_raster_image`, CCITT/JBIG2/JPX report `unsupported_filter`) and by default (`ocr: 'auto'`
  with `MIN_SCAN_IMAGE_PIXELS` small-image filtering, or `ocr: 'images'`) returns raw MCP image content blocks (0
  neurons, max 4 pages/call, 1.5 MiB/image, 4 MiB/response; `auto` also keeps extracted text on mixed PDFs). Explicit
  experimental `ocr: 'text'` transcribes pages via Workers AI `@cf/moondream/moondream3.1-9B-A2B` (max 6 pages/call,
  `max_tokens: 1500`, guarded by `USAGE_BUDGET.canvasOcrNeuronsPerDay` / `ocr:<day>` plus shared `ai:<day>`). Typed PDFs
  never run PDF parsing or OCR.
- **Grades tab** (`src/grades/`, no migration): `TrackerState.gradebook` (config field, schemas in
  `src/lib/grades-schema.ts`, calculation in `src/lib/grades.ts`, syllabus seed in `src/lib/grades-seed.ts`) stores
  per-course components (weights), manual items, a Canvas assignment → component map and pass rules. Canvas grades
  come from `GET /api/canvas/grades` (`worker/canvas-grades.ts`, session cookie, same read-only client) and are never
  stored. The average covers only the graded part (ungraded / missing / excused / pending review count as empty, not 0).
  The Worker keeps `gradebook` when an older client omits it. MCP `get_grades` (mcp-read) returns the same calculation.
- **Course syllabus ("İzlence")** (`src/grades/SyllabusPanel.tsx`, no migration): `TrackerState.syllabi` (schemas in
  `src/lib/syllabus-schema.ts`, capped at 60 000 chars; lazy logic in `src/lib/syllabus.ts` and paste parser in
  `src/lib/syllabus-parse.ts`) stores per-Ritim-course weekly planned topics, actual status (`open` / `asPlanned` /
  `different` / `noClass`), actual covered text, notes, resources and source. Rendered as a `Notlar | İzlence` view
  inside the lazy Grades tab (`SyllabusPanel` itself is `React.lazy`); reads grade weights from `state.gradebook`
  (matched via `courseCodeTokens`) and exams from `state.exams` without duplicating either. The Worker preserves
  `syllabi` when older clients omit it. MCP `get_syllabus` (`worker/mcp-syllabus.ts`, `mcp-read`) returns all or a
  filtered course's syllabus with term week dates, progress summary, joined weights/exams and explicit guidance that
  `actual`/`status` override `planned`.
  Write tools (`worker/mcp-syllabus-write.ts`, `mcp-append` except deletion, revision-locked `saveConfigAtomic` + `syllabiSchema`):
  `update_syllabus_week` (partial week update, defaults to the current academic week), `update_syllabus_course`
  (note, additive resources, planned topics via `mergeParsedWeeks`) and `delete_syllabus_item` (`mcp-delete`; week / resource /
  course; requires `userConfirmed: true`, `destructiveHint`, description tells Claude to ask the user first).
- **Academic status tab** (`src/academic/`, no migration): `TrackerState.academic` (schema `src/lib/academic-schema.ts`,
  logic `src/lib/academic.ts`) holds the official summary, curriculum courses with attempt history and prerequisites,
  AI notes and a GPA scenario. GPA is ECTS-weighted (AGÜ: latest graded attempt; S/U/EX/W/I excluded, NA = 0; letter
  points not seen on a transcript are flagged `confirmed: false`). The repo holds only the curriculum skeleton
  (`src/lib/academic-seed.ts`); grades come from the paste importer (`src/lib/academic-parse.ts`, drops identity lines,
  long digit runs and preparatory courses; the pasted text is never stored). MCP (`worker/mcp-academic.ts`, mcp-read):
  `get_academic_status`, `get_ai_notes`, `get_academic_calendar`.
- **Academic calendar** (`TrackerState.academicCalendar`, `src/lib/academic-calendar*.ts`): dated events (term, holiday,
  break, exam, registration, deadline, grades, makeup, event). Holidays are derived at render time, never written into
  `scheduleWeekSkips`: a slot on a holiday is skipped unless the week has an explicit `attend` override. A make-up day with
  `makeupFor` shows that weekday's slots read-only. "Set terms from calendar" derives week 1 / total / break weeks for
  `config.terms` after a preview. The Worker keeps both fields when an older client omits them.
- **Course photos** (`worker/course-photos.ts`, `0009`): R2 objects with D1 metadata, idempotent client-generated ids, R2 budget guard.
- **Web Push** (`worker/push.ts`, `worker/web-push-crypto.ts`, `0010`): VAPID ES256 + RFC 8291 `aes128gcm` with Web Crypto only; hourly `Europe/Istanbul` cron for reading goals and upcoming exams. The "N days before" exam push only runs while the morning digest is off.
- **Morning digest + Canvas scan** (`0013`, two crons in `wrangler.jsonc`, dispatched by `CANVAS_SCAN_CRON` in `worker/canvas-sync.ts`):
  - `0 * * * *` → `runHourlyJobs`: reading / exam pushes, then `worker/digest-job.ts` at `digest_hour` (default 07:00):
    exams from the list, unsubmitted Canvas assignments, pending urgent suggestions and a health line
    (`src/lib/morning-digest.ts`, pure). No push on an empty day; deduped per day (`digest:<date>`); `POST /api/push/digest-test` sends it now.
  - `30 * * * *` → `worker/canvas-sync.ts` every hour from 07:30 to 22:30 plus the half hour before the digest: new Canvas
    announcements (seen ids kept in `notification_sent_log` as `canvas-seen:<id>`, max 5 per run) go through the shared
    `ingestSuggestionItems` pipeline (`worker/mail-ingest.ts`) with the posting day as reference date and the mapped Ritim
    course (`src/lib/canvas-announcements.ts`). Only dated, upcoming exam / deadline / cancellation cards not already in the
    exam list are created (`source='canvas'`, `link` = announcement URL); the user accepts them. Own AI sub-cap
    (`canvasAiNeuronsPerDay`).
  - `job_status` keeps the last success / error of `canvas` and `digest` for the health line and the settings card.
  - Canvas reads shared with the MCP tools live in `worker/canvas-queries.ts`.
- **Sleep sync** (`worker/sleep-sync.ts`): merges Apple Health sleep (`samples`: one `start|end|value` line per sample, awake dropped; or `segments`), rejects future dates, never overwrites manual records. `day.sleepAuto` fingerprints what sync wrote: while it still matches, a sleep that covers it may replace it (half-synced night), a manual edit makes it stale; writes go through `guardedDayWrite` (`worker/day-write.ts`). `samples` also yields `day.sleepStages` (deep/light/REM/awake minutes, awakenings); read it only via `getSleepStages()`, which returns null once the times were edited. With it `getSleepHours()` returns time asleep, not the bedtime–wake interval. `sleepQuality` / `sleepTrouble` are the user's own rating and sync never touches them.
- **Calendar subscription** (`worker/calendar-feed.ts`, `src/lib/calendar-feed.ts`): `GET /api/calendar/<key>.ics` returns the exam list as iCalendar. Calendar apps cannot send a header, so the key is in the address: scope `calendar-read` only, revocable in Settings, never written to our logs. Notes are left out.
- **Istanbul time** (`src/lib/istanbul.ts`): the only place that turns timestamps into days and hours (fixed UTC+3); a test rejects copies.
- **AGÜ mail suggestions** (`worker/mail-ingest.ts`, `0012`; shapes in `src/lib/mail-suggestions.ts`, steps in `mail-text.ts`, `text-dates.ts`, `mail-prefilter.ts`, `mail-ai.ts`, Gmail script in `apps-script.ts`; real wordings in `tests/fixtures/announcements.mjs`): deterministic pre-filter → Workers AI JSON (daily neuron cap, rule-based fallback) → `mail_suggestions`; raw bodies are not stored and resolved rows are purged after 30 days. `0012` must be applied before deploying a Worker that reads `notification_prefs.mail_enabled`; `0013` likewise before a Worker that reads the digest / Canvas columns and `job_status`.

## Verification Strategy

Unit and integration tests (`npm test`) run directly via Node's native test runner (`--experimental-strip-types --test`) with no external test framework. Worker and import tests use `tests/helpers/sqlite-d1.mjs`, which wraps Node's built-in `node:sqlite` and enforces D1 query-count budgets (`maxQueries`) across the real SQL migrations. Component tests render with `renderToStaticMarkup`, and `npm run test:smoke` mounts the built app (one state per file in `tests/smoke/`) to catch blank-screen regressions that `build` alone cannot. R2 is simulated in tests by an in-memory bucket (`tests/helpers`). The desktop helper has a `--selftest` mode run by `npm run build:desktop` and headless `--pair/--send/--flush` modes (with `RITIM_QN_HOME` pointing at a scratch folder) for end-to-end runs against a local `wrangler dev`.

Production commands are never run by agents without the owner's explicit permission; the ordered release procedure (SQL backup first) is in [DEPLOY.md](DEPLOY.md).
