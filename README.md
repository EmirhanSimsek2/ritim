# Ritim

A full-stack personal study, day-planning, habit, and daily reflection tracker built for an Electrical & Electronics Engineering semester on **React 19**, **TypeScript**, **Cloudflare Workers**, and **Cloudflare D1 (SQLite)**.

> **Live Interactive Preview (No Login Required):** [ritim-habit-tracker.sotm-proje-merkezi.workers.dev/onizleme](https://ritim-habit-tracker.sotm-proje-merkezi.workers.dev/onizleme)  
> *Note: The UI is Turkish by default and fully available in English (switch under **Account and settings › Language**; the preview then uses English sample data as well). The `/onizleme` preview route runs entirely in-memory with sample data and resets on reload.*

## Screenshots

Taken from the `/onizleme` preview with the English UI.

| My day (`Günüm`) | Day plan (`Gün planı`) | Weekly review (`Haftalık bakış`) |
| --- | --- | --- |
| ![My day](docs/screenshots/day-view.png) | ![Day plan](docs/screenshots/day-planner.png) | ![Weekly review](docs/screenshots/weekly-overview.png) |
| **Notes & Ideas (`Notlar & Fikirler`)** | **Projects (`Projeler`)** | **My goals (`Hedeflerim`)** |
| ![Notes & Ideas](docs/screenshots/notes.png) | ![Projects](docs/screenshots/projects.png) | ![My goals](docs/screenshots/goals.png) |

## Features

- **Day View (`Günüm`)**: Log study sessions (duration, topic, method, self-rated focus, learning outcome, attempted/correct questions, obstacles) and untimed/timed non-study activities, plus sleep intervals, morning/evening mood & energy, book reading, and daily learnings (*"Bugün neler öğrendim?"*).
- **Focus Timer (`Odaklan`)**: Persistent stopwatch and 25-minute Pomodoro timer synced through account state, with direct saving into study logs or scheduled plan blocks.
- **Day Planner (`Gün planı`)**: Agenda and interactive hourly timeline with drag/resize blocks, 15-minute keyboard adjustments, day templates, overdue backlog (*"Geçmişten kalanlar"*), atomic block rescheduling (`planMoves`), and completion outcomes.
- **Goal Periods (`Hedeflerim`)**: Weekly total or daily-schedule study targets per course, daily reading/sleep targets with a coloured status indicator, and immutable historical goal periods (`goalHistory`). **Output goals** count concrete results instead of time (weekly / monthly / per term / one-off, e.g. *one physical PCB or perfboard build a month*), with a six-period history strip; when a project of the linked kind is marked *Done*, the Projects tab asks whether it should count.
- **Habit Tracker (`Alışkanlıklar`)**: Build/break habits with cue, environment, minimum step, schedule revisions (`reviseSchedule`), pause ranges, daily status logging, and weekly reviews.
- **Weekly Overview & Courses (`Haftalık bakış`, `Dersler & takvim`)**: Weekly study breakdown, focus/question accuracy stats, habit matrix, weekly learnings roll-up, course totals and exam tracking. Courses are **dynamic** (`state.courses`, archivable), with academic terms/weeks (`state.terms`), a weekly class schedule (`state.scheduleSlots`, with a fullscreen timetable) and per-week skips (`state.scheduleWeekSkips`). **Course photos** (board/whiteboard shots with EXIF date, ZIP export) live in R2.
- **Grades & Syllabus (`Not durumu`, `İzlence`)**: A weighted gradebook per course that combines syllabus weights, Canvas grades (cached in D1) and exams you enter yourself, with the average of the graded part. The syllabus panel keeps each course's weekly plan, what was actually covered (*as planned / different / no class*), resources and notes; a syllabus can be pasted in and parsed.
- **Academic Status (`Akademik durum`)**: Imports transcript and curriculum-form text into a GPA/CGPA summary, curriculum table, prerequisite view and a GPA simulator, plus an academic calendar card (term dates, holidays) that can set up the terms in one step.
- **Canvas LMS**: Read-only Canvas integration (`CANVAS_TOKEN` secret): grades for the gradebook, a scheduled announcement scan that turns new announcements into suggestion cards, and MCP tools for announcements, upcoming items, grades and course files (PDF/PPTX text, page images for scanned PDFs).
- **Notes & Ideas (`Notlar`)**: Rich-text notes (TipTap) with title, tags, project space, priority, pin/archive, trash, photo/PDF attachments, voice recordings (optional AI transcription), Markdown export and print. Open checklist items in a note can be sent straight to today's plan. Drawings from older notes stay visible as read-only previews (the drawing editor was removed in v3). Quick capture via command palette and PWA shortcuts. **Inbox triage** (*Ayıkla*): go through Inbox notes one by one with the keyboard – `1`–`9` move to a course/project, `K` take out of the Inbox, `A` archive, `S` skip, `D` delete, `Enter` open.
- **Projects (`Projeler`)**: Focus hub with a WIP limit (`projectWipLimit`, default 2), statuses `active/parked/idea/done/archived`, steps, due dates, a swap dialog when the limit is reached, parts lists linked to the inventory, and an *Active projects* card on the Today screen.
- **Inventory (`Envanter`)**: Stock of electronic components (name, category, spec, quantity, low-stock threshold) with per-record conflict detection, bulk add from shopping lists, photos, PDF invoices or product links (optional Gemini/Groq recognition).
- **AGÜ mail suggestions**: A free Google Apps Script forwards university emails to `POST /api/mail-ingest`; Workers AI (with a rule-based fallback) turns them into exam/deadline/cancellation suggestions. Attachment names and HTML-only emails are understood; a cancellation can cross out that week's sessions in the timetable, a deadline can open a school project or a plan block, and recently handled suggestions can be undone. The script sends a heartbeat every 6 hours so a silent pipeline is flagged after 48 hours. Raw email bodies are never stored.
- **Remote MCP + OAuth 2.1**: `/mcp` exposes tools to MCP clients such as claude.ai Custom Connectors (PKCE S256 + dynamic client registration, scoped device tokens): read tools for the overview, notes, courses, grades, syllabi, academic status and Canvas, plus tools that add and edit records (exams, schedule, notes, inventory, projects, goals, habits, daily records, plan, syllabi) and, with a separate permission and a confirmation each time, delete them.
- **Notification centre**: A bell in the top bar collects urgent AGU emails, exams in the next 7 days, a missed reading goal, the backup reminder, sync failures, idle active projects and low-stock parts; items can be hidden for today, categories muted, and the whole section turned off (Settings › Appearance).
- **Web Push & sleep sync**: Hourly reminders (reading goal, upcoming exams, urgent mail) and an optional **morning digest** (exams, unsubmitted Canvas assignments and pending urgent suggestions in one notification at a chosen hour) via dependency-free VAPID Web Push; iPhone Apple Health sleep imported through an iOS Shortcut (`POST /api/sleep-sync`) without overwriting manual records.
- **Offline PWA**: Installable app shell, notes/media/inventory writable offline through an IndexedDB outbox that syncs when back online; other tabs are read-only offline. Changes the server keeps rejecting are listed under *Hesap ve ayarlar → Senkron* with *Yeniden dene* (retry); an attachment that can never be uploaded can be discarded there so it no longer blocks later note saves.
- **Desktop Quick Note "Kıvılcım" / Spark (Windows)**: A tiny native tray helper (`desktop/quick-note/`, ~70 KB, ~3.5 MB RAM idle) opens a note window from anywhere with **Win+Alt+N** (changeable from the tray menu), works keyboard-only, starts with Windows and queues notes on disk while offline. Notes land in the Notes inbox. **Win+Alt+O** opens a compact Focus timer window.
- **Turkish / English UI**: Switchable language (`src/i18n/`), Turkish by default.
- **Free-tier guard**: R2 and Workers AI usage is capped inside the Worker (`worker/usage-budget.ts`) so the free quota is never exceeded.
- **Backup & Appearance**: Full JSON export with a gentle reminder (*Son yedeğin X gün önce*, after 14 days on the Today screen; snooze 7 days), chunked transactional backup import, 7 colour palettes with dark/light/system modes, a glass interface and a **Theme Studio** (custom ambient light, accent/background/card colours with WCAG AA contrast).

## Tech Stack & Engineering Highlights

- **Frontend**: React 19, TypeScript (`strict: true`), Vite, Zod, `lucide-react`, PWA manifest & custom responsive CSS.
- **Backend**: Cloudflare Workers (`worker/index.ts`, `worker/import.ts`) + Cloudflare D1 (`migrations/`).
- **Optimistic Concurrency**: Diff-based patches (`src/lib/patch.ts`) and atomic `D1.batch()` revision checks (`HTTP 409` conflict protection) prevent stale tabs from overwriting newer data.
- **Shared Validation**: Identical Zod schemas validate data on the client, API boundaries, and staged backup imports.
- **Testing**: 880+ automated unit, component and Worker/D1 integration tests (`npm test`), plus one smoke test per UI state that mounts the built app (`npm run test:smoke`, 22 states), using Node's native `--experimental-strip-types --test` runner and an in-memory `node:sqlite` D1 adapter (all 14 real migrations).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details on the data model, revision locking, chunked import pipeline, and security model.

## Project Structure

```text
├── src/                  # React UI, components, CSS themes, and pure domain logic (src/lib/)
├── worker/               # Cloudflare Worker API router and staged backup importer
├── migrations/           # D1 SQLite schema migrations
├── public/               # PWA manifest, app icons, pre-paint theme script, CSP headers
├── tests/                # Unit & Worker/D1 integration tests (*.test.mjs) + sqlite-d1 helper
├── scripts/              # Utility scripts (login key hash generator, SVG-to-PNG icon generator)
├── desktop/quick-note/   # Windows Quick Note helper (single-file C/Win32) + generated palette header
├── docs/                 # Technical architecture notes
├── wrangler.example.jsonc
└── .dev.vars.example
```

> **Course Configuration:** Courses, terms and the weekly schedule are user data (`state.courses`, `state.terms`, `state.scheduleSlots`), edited in *Dersler & takvim*; the schemas live in [`src/lib/academics.ts`](src/lib/academics.ts). The six original course IDs are kept for older records.
>
> **App Icon Generation:** [`scripts/generate-app-icons.mjs`](scripts/generate-app-icons.mjs) imports `sharp` (intentionally omitted from `package.json`); install it temporarily (`npm install --no-save sharp`) if you want to regenerate PNG icons from [`public/favicon.svg`](public/favicon.svg).

## Local Development

### Prerequisites
- Node.js **24+** (uses `--experimental-strip-types` and `node:sqlite` for tests)
- npm

### 1. Install dependencies & run checks

```bash
npm install
npm test
npm run test:smoke
npm run build
```

`npm run build` runs `tsc --noEmit` and `vite build` (which also generates the Service Worker asset list and shortcut icons). `npm run test:smoke` mounts the built app to catch blank-screen regressions.

### 2. Configure local Worker environment

1. Copy templates:
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   cp .dev.vars.example .dev.vars
   ```
2. Generate a personal login key and write its SHA-256 digest to `.dev.vars`:
   ```bash
   node scripts/generate-login-key.mjs --write-local
   ```
3. Apply local D1 migrations and start the Worker dev server:
   ```bash
   npx wrangler d1 migrations apply ritim-db --local
   npm run dev
   ```
   Open `http://127.0.0.1:5174` (or `http://127.0.0.1:5174/onizleme` for the no-login demo).

## Desktop Quick Note (Windows)

A background helper that adds a global shortcut for Ritim's quick notes, even when the app is closed. It only uses Windows' own libraries (no runtime to install) and talks to the Worker through `POST /api/quick-notes` with a device token that can **only add notes**.

### Build

1. Install [MSYS2](https://www.msys2.org), then in the *MSYS2 UCRT64* shell:
   ```bash
   pacman -S mingw-w64-ucrt-x86_64-gcc
   ```
   The build script finds `gcc` on `PATH`, at `C:\msys64\ucrt64\bin\gcc.exe`, or via the `RITIM_GCC` environment variable.
2. Build (regenerates the colours from `src/palettes.css`, compiles, and runs the built-in self-test):
   ```bash
   npm run build:desktop
   ```
   Output: `desktop/quick-note/build/ritim-quick-note.exe` (gitignored). This is separate from `npm run build`.

### Install, update & pair

1. Install (or update) with one command – it builds, closes the running helper gracefully (an unsaved draft is kept), copies the exe to `%LOCALAPPDATA%\Programs\Ritim\` and starts the new version in the background:
   ```bash
   npm run install:desktop
   ```
   Updates always come from a local build of this repository; the helper never downloads executables. Pairing and settings survive updates. The tray menu shows the installed version (`package version+git commit`), also available via `ritim-quick-note.exe --version`.
2. On first run the window asks for a pairing code.
3. In Ritim open **Hesap ve ayarlar → Masaüstü Hızlı Not**, name the device, click **Bağlantı kodu oluştur** and copy the code (`ritim1|…`; shown only once, it also carries your palette and theme).
4. Paste it into the helper window and press **Enter**. The helper turns on *Windows ile başlat* and switches to note mode.

### Use

| Key | Action |
| --- | --- |
| **Win+Alt+N** | Open / hide the note window |
| **Win+Alt+O** | Show / hide the Focus window (a small Edge app window with only the Focus timer) |
| **Enter** | Save (the window hides immediately) |
| **Shift+Enter** | New line |
| **Esc** | Close (when there is text: press **Esc** again within 3 s to discard; typing continues the note) |

If the window loses focus while it contains text (a stray click, Alt+Tab, a notification), it stays open and dims instead of disappearing; click it or press the shortcut to continue. An empty window simply hides.

**Focus window:** the tray menu has *Odak penceresi* (show), *Odak penceresi hep üstte* (keep it above other windows; on by default), *Odak penceresini hazır tut* (on by default) and *Odak kısayolunu değiştir…*. It opens `/odak` (its own path, so Edge keeps its small size apart from the main Ritim window) with the same Edge profile as `npm run install:app`, so sign in there once. To open as fast as the note window, the helper keeps the Focus window loaded but hidden (also after you close it with ×); this costs about 370 MB of Edge memory. Turn off *hazır tut* to free it; the shortcut then starts Edge each time (about 0.5–2 s).

`#tags` work as in the app. The tray icon menu shows pending notes and offers *Bekleyenleri şimdi gönder* (send now), *Tema*, *Kısayolu değiştir…* (change shortcut), *Windows ile başlat* (start with Windows), *Bağlantı kodunu değiştir* (re-pair), *Veri klasörünü aç* (open data folder) and *Çıkış* (exit).

### Data, offline & removal

- Everything lives in `%LOCALAPPDATA%\Ritim\`: `config.ini` (server, palette, theme, `hotkey`; the token is encrypted with Windows DPAPI), `outbox\` (notes waiting to be sent) and `failed\` (notes the server refused as invalid; never deleted silently).
- A note is written to disk before the window closes and is retried with backoff (5 s → 5 min), on network changes and after sleep until the server confirms it. Re-sending never creates duplicates.
- To use a different shortcut choose *Kısayolu değiştir…* in the tray menu, press the new combination (Win/Ctrl/Alt/Shift + A–Z, 0–9, F1–F24 or Space) and **Enter**; a combination already taken by another program is refused. It is stored as `hotkey=` in `config.ini`.
- A half-written note survives exit, sign-out and updates (`draft.txt`) and is restored in the window next time.
- Revoke a device under **Masaüstü Hızlı Not** in the app; its queued notes stay on disk and are sent after you pair again. To uninstall: untick *Windows ile başlat*, choose *Çıkış* (or run the exe with `--quit`), then delete the exe and `%LOCALAPPDATA%\Ritim\`.
- The server needs migration `0007_device_tokens.sql`.

## Ritim as a desktop app (Windows, Edge app mode)

`npm run install:app` opens Ritim like a native app, independent of your everyday browser (e.g. Zen): it creates `Ritim.lnk` on the Desktop and in the Start menu that launches Microsoft Edge in `--app` mode (no frame, no address bar) with an **isolated profile** in `%LOCALAPPDATA%\Ritim\web-profile`. Service Worker, offline cache, microphone and Web Push work as in the browser.

- Options: `--url=https://…` (defaults to the live address), `--no-launch`.
- The icon is `%LOCALAPPDATA%\Programs\Ritim\ritim.ico`; if it does not exist it is generated from `public/icon-192.png` (no dependencies).
- An old `PID.lnk` (previous app name) is renamed, never deleted, to `Ritim.lnk` and updated; the Quick Note helper's shortcut is left alone.
- First launch: enter your login key once, the isolated profile does not share cookies with Zen or your normal Edge profile.
- Pin it from the running window's taskbar icon. If the pinned icon and the window show up as two separate taskbar buttons, use *⋯ → Apps → Install this site as an app* in that window instead; it registers a proper app entry with its own taskbar identity.
- Notifications while the window is closed require Edge to keep running in the background for this profile (*Settings → System and performance → Continue running background extensions and apps*); otherwise pushes arrive while the window is open.

## Deploying to Cloudflare

1. Create a D1 database (`npx wrangler d1 create ritim-db`) and fill in `account_id` and `database_id` in your local `wrangler.jsonc` (gitignored).
2. Apply remote migrations:
   ```bash
   npx wrangler d1 migrations apply ritim-db --remote
   ```
3. Set the production login key hash secret:
   ```bash
   npx wrangler secret put LOGIN_KEY_HASH
   ```
4. Create the R2 bucket for media (`npx wrangler r2 bucket create ritim-media`) and add the `MEDIA` (and optional `AI`) bindings from `wrangler.example.jsonc`.
5. Build and deploy:
   ```bash
   npm run deploy
   ```

For an existing live instance with real data, follow the ordered checklist in [docs/DEPLOY.md](docs/DEPLOY.md) (backup first, then migrations, then deploy).

## License

[MIT](LICENSE)
