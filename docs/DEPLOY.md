# Production Deployment — Ritim

Run these commands in order from `C:\Projects\Bireysel\ritim`. AI agents run remote Cloudflare commands **only when the user explicitly requests them or the Autonomy level in `AGENTS.md` allows them** (production holds real personal data; always take a backup before remote migrations or deploy).

Full historical deployment log (2026-11-19 to 2026-12-09, Turkish): `docs/archive/CANLIYA_CIKIS_ARSIV.md`.

## 0. Prerequisites (one-time)
- `npx wrangler whoami` must point to the Cloudflare account hosting `ritim-habit-tracker` and `ritim-db` (`1531` email).
  This PC uses two accounts, so Ritim has its own Wrangler profile `ritim`; the default login belongs to Power Studio, so
  do not `logout`. Bind it once with `npx wrangler auth activate ritim C:\Projects\Bireysel\ritim`; until then add
  `--profile ritim` to every remote command. If the login expired: `npx wrangler auth create ritim`.
- Root `wrangler.jsonc` must exist (gitignored; copied from `wrangler.example.jsonc` with real `account_id` and `database_id`).
- Dry-run check (uploads nothing): `npm run build` then `npx wrangler deploy --dry-run`. Verify bindings: `env.DB`, `env.MEDIA`, `env.AI`, `env.ASSETS`.

## 1. Local verification (before deploy)
```powershell
npm test
npm run test:smoke
npm run build
```
All three must pass. Optional local end-to-end check: `npx wrangler d1 migrations apply ritim-db --local` and `npm run dev`.

## 2. Backups (mandatory before deploy or migration)
1. **JSON export (in app):** Settings → *Download my data*. Save safely outside the repo.
2. **D1 SQL dump (read-only):**
   ```powershell
   npx wrangler d1 export ritim-db --remote --output C:\Projects\Bireysel\yedekler\ritim-yedekler\ritim-yedek-YYYY-MM-DD.sql
   ```
   Contains personal data — never commit to GitHub.
3. **R2 media backup (note attachments + course photos):** JSON and SQL backups do **not** include R2 binaries. Incremental and read-only (skips files already present locally with matching size):
   ```powershell
   $env:RITIM_URL='https://ritim-habit-tracker.sotm-proje-merkezi.workers.dev'
   npm run backup:media -- --dry-run
   npm run backup:media
   ```
   - Default output: `C:\Projects\Bireysel\yedekler\ritim-yedekler\media` (`--out <dir>` to override). Saves under `notes/` and `course-photos/<course>/w<week>/` with a local `manifest.json`. Local files are never deleted (`onServer: false` if removed on server).
   - Prompts for the personal login key silently (never echoed or written to disk), opens a temporary session, and logs out on exit.
   - **Important:** *Settings → Restore from backup* deletes R2 attachments for notes absent from the backup. Always run `npm run backup:media` before restoring an older JSON backup.
   - **Putting files back:** after restoring the JSON backup, `npm run restore:media -- --dry-run` lists what the server lacks and `npm run restore:media` uploads only those files (nothing is replaced; attachments whose note is gone are reported as `not_found`).

## 3. Database migrations (only if new `migrations/00NN_*.sql` files exist)
Always apply migrations **before** deploying the Worker:
```powershell
npx wrangler d1 migrations apply ritim-db --remote
```
Check `git diff <last-deployed-commit> -- migrations/` first; skip this step when no new migration exists.

**Cron triggers** live in the gitignored root `wrangler.jsonc` (`triggers.crons`); keep them equal to
`wrangler.example.jsonc`. There are two: `0 * * * *` (pushes + morning digest) and `* * * * *` (`REMINDER_CRON`: timed event
reminders, then Canvas grade checks on quarter-hours and announcements at :30). Do not add `*/15 * * * *` next to it, or
Canvas work runs twice; a leftover `30 * * * *` is ignored. Workers Free allows five Cron Triggers. `wrangler deploy` applies them.
Both `0015_*` migrations are already applied remote under these names: never rename them.

## 4. Deploy
```powershell
npm run deploy
```
(`npm run build && wrangler deploy`.) Record the new **Version ID** printed at the end in the table below and in `docs/STATUS.md`.

## 5. Post-deploy sanity check (2–5 min)
- Open `https://ritim-habit-tracker.sotm-proje-merkezi.workers.dev`, log in, and confirm core tabs (Today, Focus, Notes, Inventory, Projects, Settings) load with existing data.
- Verify any changed feature (e.g., new media upload, offline banner, Quick Note helper, push).

## 6. Rollback
```powershell
npx wrangler deployments list
npx wrangler rollback <previous-version-id>
```
- **Schema warning:** Rolling back to before `20174af0` (Project & Focus Hub) breaks config saves if any project has status `parked` or `idea`, and silently strips `steps`/`kind`/`courseId`/`dueDate`/`location`/`parkNote`/`projectWipLimit`. Always export a fresh JSON backup before rolling back across that boundary.

## Free-tier quota guards (`worker/usage-budget.ts`)
Cloudflare R2 and Workers AI lack hard billing caps, so the Worker reserves budget locally and returns HTTP 429/507 before exceeding free tiers:

| Resource | Cloudflare Free Tier | App Cap | On Limit |
| --- | --- | --- | --- |
| R2 storage | 10 GB | 9 GB (`media` sum) | Reject upload (507); deletes allowed |
| R2 Class A (writes) | 1M / month | 500k / month | Reject writes (429) until next month |
| R2 Class B (reads) | 10M / month | 5M / month | Reject reads (429) until next month |
| Workers AI (transcribe/mail/Canvas/OCR) | 10k neurons / day | 8k neurons / day (mail ≤ 3k, Canvas ≤ 1.5k, OCR ≤ 2.5k) | Reject AI calls (429) / rule-based or `ocr='images'` fallback until next day |

R2 deletes are free and never blocked. Keep Workers on the **Free** plan (`Workers & Pages → Plans`) so overages fail cleanly instead of billing.

## Recent deployments
*(Older deployments archived in `docs/archive/CANLIYA_CIKIS_ARSIV.md`.)*

| Date | Summary | Version ID | Rollback Target |
| --- | --- | --- | --- |
| 2026-12-30 | A calendar link created while the link list still loads stays listed (`src/components/CalendarFeedSettings.tsx`). No migration, no Worker change, crons unchanged. Backup: `ritim-yedek-TAKVIM-LISTESI-ONCESI-2026-12-30.sql`. Branch `claude/backup-folder-path`. | `e53d79de-82fd-4cc3-b622-89941e8cefdb` | `4cad67d8-86fe-4a35-8f69-f10ca1551c78` |
| 2026-12-30 | The MCP consent page returns to the client in Chrome: its CSP `form-action` now allows the registered redirect origin (`worker/mcp-oauth.ts`). No migration, crons unchanged. Backup: `ritim-yedek-ONAY-SAYFASI-ONCESI-2026-12-30.sql`. Branch `claude/oauth-consent-redirect`. | `4cad67d8-86fe-4a35-8f69-f10ca1551c78` | `6b834ad6-52c7-41de-8b8a-f21fa7dafbcd` |
| 2026-12-30 | MCP tool `get_canvas_file_link`: the original of any Canvas file through a signed link that lasts 5 minutes (`worker/canvas-file-link.ts`). No migration, no new secret, crons unchanged. Backup: `ritim-yedek-CANVAS-LINK-ONCESI-2026-12-30.sql`. Branch `claude/canvas-file-link`. | `6b834ad6-52c7-41de-8b8a-f21fa7dafbcd` | `2e5472e7-4970-4fac-9601-bacb815337eb` |
| 2026-12-30 | Theme templates survive a device with cleared storage and a restored look (`src/lib/appearance-sync.ts`, `src/tracker/useAppearanceSync.ts`). No migration, crons unchanged. Backup: `ritim-yedek-SABLON-DUZELTME-ONCESI-2026-12-30.sql`. Branch `claude/keep-theme-templates`. | `2e5472e7-4970-4fac-9601-bacb815337eb` | `a3485af6-f0a8-4d9f-a5aa-4fdedd2b5fa8` |
| 2026-12-30 | The "Check sync" button in Settings shows its result and also sends the offline queue (`src/components/SyncCheckButton.tsx`). No migration, no Worker change, crons unchanged. Backup: `ritim-yedek-SENKRON-DUGMESI-ONCESI-2026-12-30.sql`. Branch `claude/sync-check-feedback`. | `a3485af6-f0a8-4d9f-a5aa-4fdedd2b5fa8` | `f7012eef-e581-4976-8197-6864d6ac5a1b` |
| 2026-12-30 | Canvas grade mails ("Assignment Graded: …") open no suggestion card; the grade push already reports them. No migration, crons unchanged. Backup: `ritim-yedek-NOT-MAILI-ONCESI-2026-12-30.sql`. Branch `claude/skip-grade-mails`. | `f7012eef-e581-4976-8197-6864d6ac5a1b` | `3d7ef005-e990-4855-8704-33dfbc2eeeed` |
| 2026-12-29 | A suggestion card about an exam in the list updates that entry (`src/lib/listed-exam.ts`) instead of adding it twice. No migration, crons unchanged. Backup: `ritim-yedek-TEK-SINAV-ONCESI-2026-12-29.sql`. Branch `claude/no-duplicate-exams`. | `3d7ef005-e990-4855-8704-33dfbc2eeeed` | `6048e300-1718-419a-b4dc-56af52200474` |
| 2026-12-29 | Canvas exam posts that name no day open a card with an empty date; posts that only give exam results do not. No migration, crons unchanged. Backup: `ritim-yedek-TARIHSIZ-SINAV-ONCESI-2026-12-29.sql`. Branch `claude/undated-exam-cards`. | `6048e300-1718-419a-b4dc-56af52200474` | `7af9db5a-25e3-44d2-9aff-49aca3d59ad6` |
| 2026-12-29 | Calendar subscription (`/api/calendar/<key>.ics`, scope `calendar-read`), one Istanbul date module, `mail-suggestions.ts` split, wider announcement test set (audit D7, UI 9, roadmap). No migration, crons unchanged. Backup: `ritim-yedek-TAKVIM-ONCESI-2026-12-29.sql`. Branch `claude/calendar-feed`. | `7af9db5a-25e3-44d2-9aff-49aca3d59ad6` | `507e23d0-5d86-4ac5-9f91-56e7ea5e4f25` |
| 2026-12-29 | Suggestion UI (audit O6, O8, O9, O11, UI 1–8): one main button per card, one-day crossing, push opens its card, safe settings form, status card, hourly Canvas scan. No migration, crons unchanged. Backup: `ritim-yedek-ARAYUZ-ONCESI-2026-12-29.sql`. Branch `claude/suggestion-ui`. | `507e23d0-5d86-4ac5-9f91-56e7ea5e4f25` | `3d831f2c-6d3e-4d1a-8f9b-9006ef7767f6` |
| 2026-12-29 | Reliable notifications (audit O4, O5, O7, O10, D4–D6): reminder retry, push lifetime, subscription renewal, second digest try. No migration, crons unchanged. Backup: `ritim-yedek-BILDIRIM-ONCESI-2026-12-29.sql`. Branch `claude/reliable-notifications`. | `3d831f2c-6d3e-4d1a-8f9b-9006ef7767f6` | `fccc18ea-c906-4eb5-9c01-6fa7a43608e9` |
| 2026-12-29 | Right course, right date (audit O1–O3, D1–D3): one course filter, exam ranges, one card per Canvas post, whole-word course names. No migration, crons unchanged. Backup: `ritim-yedek-GEC-MAIL-ONCESI-2026-12-29.sql`. Branch `claude/right-course-right-date`. | `fccc18ea-c906-4eb5-9c01-6fa7a43608e9` | `d190ce67-1b20-4ffb-b229-8d30ce68ea29` |
| 2026-12-29 | AI summaries grounded in the message (`src/lib/ai-grounding.ts`): no added advice, dates or times. No migration, crons unchanged. Backup: `ritim-yedek-OZET-DENETIMI-ONCESI-2026-12-29.sql`. Branch `claude/grounded-summaries`. | `d190ce67-1b20-4ffb-b229-8d30ce68ea29` | `c96a9241-9bd6-4179-a6ec-c94fe6b5682b` |
| 2026-12-29 | Announcement criticals (audit K1–K5): real cancellation wordings, exam times, corrections under the same subject, mail-day dates, last real mail; migration `0016` applied first, crons unchanged. Backup: `ritim-yedek-DUYURU-KRITIKLERI-ONCESI-2026-12-29.sql`. Branch `claude/announcement-criticals` (`f7beb72`). | `c96a9241-9bd6-4179-a6ec-c94fe6b5682b` | `2eebd9c8-fd11-4a5b-946b-b55a9cf77b9f` |
| 2026-12-25 | Sleep sync saves each night to its own wake date: a short last night was lost to a longer previous night in the same sync; no migration, crons unchanged. Backup: `ritim-yedek-UYKU-GECE-SECIMI-ONCESI-2026-12-25.sql`. Branch `claude/sleep-latest-night` (`faf7e5a`). | `2eebd9c8-fd11-4a5b-946b-b55a9cf77b9f` | `4f51af43-c952-4a9e-95bc-633abe9ae678` |
| 2026-12-25 | "I dropped this course" in Academic status: records F, silences its Canvas grade pushes, undo; no migration, crons unchanged. Backup: `ritim-yedek-DERS-BIRAKMA-ONCESI-2026-12-25.sql`. Branch `claude/drop-course` (`9cb1d51`). | `4f51af43-c952-4a9e-95bc-633abe9ae678` | `299f8b24-0a08-4b55-8678-9d25522816ec` |
| 2026-12-25 | 2026-12-24 audit fixes: offline notes with crash drafts, restorable large notes, cheap state poll (`worker/state.ts`), retried grade pushes, error diagnostics, `restore:media`, settings size line, zod 4; `CANVAS_IGNORED_COURSES` var added; no migration; unused `30 * * * *` cron removed. Backup: `ritim-yedek-DENETIM-2-ONCESI-2026-12-25.sql`. Branch `claude/audit-fixes-rebased` (`ec2ac3f`). | `299f8b24-0a08-4b55-8678-9d25522816ec` | `e4ebbb32-294f-47f8-bd37-5ed8ce8adb01` |
| 2026-12-23 | MCP plan block tools (`list_plan_blocks`, `update_plan_block`, `delete_plan_block`, `worker/mcp-plan.ts`), stable ids for blocks stored without one; no migration. Backup: `ritim-yedek-MCP-PLAN-BLOK-ONCESI-2026-12-23.sql`. Branch `feat/mcp-plan-block-edit` (`358be5d`, merge `6b6c001`). | `e4ebbb32-294f-47f8-bd37-5ed8ce8adb01` | `f6d5870e-716c-42f5-bcb1-d75050437947` |
| 2026-12-23 | Desktop and tablet UI audit (23 findings): one-row menu with "Okul" and a "Diğer" list, open tab in the URL, unsaved-form question, two-column My day and Day plan, list + open item in Notes and Projects, grouped Settings, shorter Academic and Grades, undo after school deletes, 44px tablet targets; no migration, no Worker change, crons unchanged. Backup: `ritim-yedek-MASAUSTU-TABLET-ONCESI-2026-12-23.sql`. Commit `aace980` on `feat/desktop-tablet-ui` (deployed from the identical working tree). | `f6d5870e-716c-42f5-bcb1-d75050437947` | `de866356-9f61-4f9b-a975-820ab986ab49` |
| 2026-12-23 | Calmer phone UI: daily tabs in the bottom bar with an active "Diğer", 48px Spark icon that hides on scroll down, compact Focus, Notes and Projects filters and forms behind buttons, Settings in four groups below the sync card; desktop layout unchanged; no migration, no Worker change, crons unchanged. Backup: `ritim-yedek-TELEFON-MENU-ONCESI-2026-12-23.sql`. Branch `feat/phone-nav`, commit `28dcaf9` (deployed from `main` at `db4bee8`). | `de866356-9f61-4f9b-a975-820ab986ab49` | `bd46d520-4c76-4144-9942-8fd3077d488c` |
| 2026-12-23 | My day batch 2: on phones the reading and sleep boxes replace duplicate cards, record rows open the edit form, learnings form on demand; every width: check-in rows open the diary, "Sil" in the record form, own courses in the learning tags, one calendar icon; no migration, no Worker change, crons unchanged. Backup: `ritim-yedek-TELEFON-GUNUM-2-ONCESI-2026-12-23.sql`. Branch `feat/phone-today-2`, commit `72c63c8`. | `bd46d520-4c76-4144-9942-8fd3077d488c` | `405b0e4f-3348-4879-94e1-8a94a9c1d69e` |
| 2026-12-23 | Shorter My day on phones (closed "Daha fazla" section, newest 3 entries), phone text at least 12px, running timer strip first at every width; no migration, no Worker change, crons unchanged. Backup: `ritim-yedek-TELEFON-GUNUM-ONCESI-2026-12-23.sql`. Branch `feat/phone-today`, commit `a68cbdf` (deployed from the identical working tree). | `405b0e4f-3348-4879-94e1-8a94a9c1d69e` | `4219c707-cc81-4cad-a482-e4a767c34a8a` |
| 2026-12-23 | Sleep stages, awakenings and real time asleep from the band (`day.sleepStages`), plus a one-tap sleep rating card on My day; no migration, crons unchanged. Backup: `ritim-yedek-UYKU-EVRE-ONCESI-2026-12-23.sql`. Deployed from the working tree on top of `cc9d329`. | `4219c707-cc81-4cad-a482-e4a767c34a8a` | `2d690d45-a3fb-4656-87bc-73a623f5b3a4` |
| 2026-12-22 | Sleep sync for a Huawei band: line-based `samples` body, half-synced night completed via `day.sleepAuto`, step-by-step Shortcut guide in Settings; no migration, crons unchanged. Backup: `ritim-yedek-UYKU-SENKRON-ONCESI-2026-12-22.sql`. Deployed from the working tree on top of `ffa81a5`. | `2d690d45-a3fb-4656-87bc-73a623f5b3a4` | `f983e921-e91f-4fba-943c-ac2e4409bd4d` |
| 2026-12-22 | Timed event reminders restored (`main` at `87b102b`, merge of `feat/event-reminders`): the per-minute cron runs reminders, then Canvas jobs; no migration, crons unchanged. Verified: `reminder_cache` rebuilt at 07:46 UTC (that run used 18 ms CPU, outcome ok). Backup: `ritim-yedek-HATIRLATMA-MERGE-ONCESI-2026-12-22.sql`. | `f983e921-e91f-4fba-943c-ac2e4409bd4d` | `5aebc71a-3b87-4026-89b7-f75e9d8f67d2` |
| 2026-12-22 | First audit batch (PR 2, merge `54c4edd`; deployed from `main` at `6971d01`): note conflicts surfaced in sync failures, worker error logging, separate MCP delete scope, consent page fixes; no migration, crons unchanged. Backup: `ritim-yedek-DENETIM-ONCESI-2026-12-22.sql`. | `5aebc71a-3b87-4026-89b7-f75e9d8f67d2` | `0b7b9864-0505-487f-a6c1-536a78d22dfe` |
| 2026-12-21 | `main` merge (`cdc7696`): `feat/ui-fixes-2026-12-20` (reading book picker, iPhone modal fix, cadence-bars logo) + instant Canvas grade notifications (`1ede99f`, 15-min grade checks via the per-minute tick); migration `0015_canvas_grade_notifications.sql` was already applied remote (`migrations list` clean). Live crons unchanged: `0 * * * *`, `30 * * * *` (legacy, ignored), `* * * * *`. Backup: `ritim-yedek-MAIN-MERGE-ONCESI-2026-12-21.sql`. | `0b7b9864-0505-487f-a6c1-536a78d22dfe` | `a8db1932-0bf8-4b2b-a1ea-bc1255a754d4` |
| 2026-12-20 | New Ritim cadence-bars logo & unified brand suite: Concept 3 `favicon.svg` + regenerated PNG icons (`?v=ritim-4`), sage-ink shortcut icons (`#344239` / `#f6f8f5` in `shortcut-note.svg`, `shortcut-voice.svg`, `shortcut-icons.mjs`), and theme-aware `<BrandMark />` SVG (`src/components/BrandMark.tsx`, `globals.css`, `glass.css`); no migration. Backup: `ritim-yedek-LOGO-2026-12-20.sql`. | `a8db1932-0bf8-4b2b-a1ea-bc1255a754d4` | `471a9c91-cd2b-4a02-a4c0-18b0a34db425` |
| 2026-12-20 | UI fixes & new logo (`feat/ui-fixes-2026-12-20`): reading book pre-fill & history picker (`extractRecentBooks`, `ReadingForm`), sage gray-green geometric `r.` SVG logo & regenerated PWA/Apple icons (`?v=ritim-3`), iPhone modal stacking & safe-area padding fix (`mobile-shell.css`, `quick-capture.css`, `Tracker.tsx`); no migration. Backup: `ritim-yedek-UI-FIXES-ONCESI-2026-12-20.sql`. | `471a9c91-cd2b-4a02-a4c0-18b0a34db425` | `ced91db1-c8b1-4af0-95b4-de54345d2fe0` |
| 2026-12-19 | Timed event reminders: per-minute cron `* * * * *` (`worker/event-reminders.ts`, `src/lib/event-reminders.ts`), Settings › Bildirimler › *Etkinlik hatırlatmaları*, optional exam time/kind; migration `0015_event_reminders.sql` applied remote (first per-minute run built `reminder_cache` at 22:45 UTC). Backup: `ritim-yedek-0015-HATIRLATMA-ONCESI-2026-12-19.sql`. Branch `feat/event-reminders` (`4837e58`). | `ad4d3657-568e-4741-9806-b51d7371466c` | `ced91db1-c8b1-4af0-95b4-de54345d2fe0` |
| 2026-12-19 | `/onizleme` uses English sample data when the UI language is English (`demoState`/`demoNotes`/`demoInventory`/`demoProjects` take a locale, default `tr`); README and screenshots refreshed; no migration. Backup: `ritim-yedek-DEMO-EN-ONCESI-2026-12-19.sql`. Commits `9c5b6a2`, `5926f90`. | `ced91db1-c8b1-4af0-95b4-de54345d2fe0` | `9483afdd-6e62-4d91-9fdd-8037d2b0a1f9` |
| 2026-12-16 | Canvas OCR update: `ocr:'auto'` returns embedded scanned page images at 0 neurons (`effectiveMode:'images'`, keeps extracted text on mixed PDFs, keeps `small_image` guard), experimental `ocr:'text'` adds diagnosable failure `reason` (`ai_error`/`empty_response`/`subrequest_limit`) + safe `console.error` logs, and all-`unsupported_filter` ranges drop the misleading continuation prompt; no migration. Backup: `ritim-yedek-CANVAS-OCR-AUTO-ONCESI-2026-12-16.sql`. Branch `feat/canvas-ocr` (`d6308c4`). | `9483afdd-6e62-4d91-9fdd-8037d2b0a1f9` | `06dabdd1-a724-407a-92a0-64a6cf2cf4b0` |
| 2026-12-16 | Scanned PDF OCR fallback for `read_canvas_file` (`worker/pdf-images.ts`, `worker/canvas-ocr.ts`, `@cf/moondream/moondream3.1-9B-A2B` with `max_tokens=1500` + `ocr:<day>` 2,500 neuron sub-cap, `MIN_SCAN_IMAGE_PIXELS` `small_image` guard in `auto`, zero-neuron `ocr='images'` mode); no migration. Backup: `ritim-yedek-CANVAS-OCR-ONCESI-2026-12-16.sql`. Branch `feat/canvas-ocr` (`7855d7c`, `b14d414`). | `06dabdd1-a724-407a-92a0-64a6cf2cf4b0` | `a2806bed-34f4-4240-9fac-b91fdd0d67b4` |
| 2026-12-16 | Read-only Canvas file MCP tools (`list_canvas_files`, `read_canvas_file`, `worker/mcp-canvas-files.ts`, `worker/canvas-files.ts`, `worker/pptx-text.ts`, `CanvasClient.download` with `302 -> /login` Bearer retry and HTML guard); no migration. Backup: `ritim-yedek-CANVAS-DOSYALAR-ONCESI-2026-12-16.sql`. Branch `feat/canvas-files-mcp` (`f736558`, `f141aef`). | `a2806bed-34f4-4240-9fac-b91fdd0d67b4` | `b36b1c8a-0d2a-4660-ac2e-87714aceada2` |
| 2026-12-15 | Idle timer re-render fix (`Tracker.tsx`), Theme Studio ↔ Light/Dark harmony, unified course linking + School Hub switcher + `Not ortalaması` rename, unified upcoming deadlines (`upcoming-deadlines.ts`), Notes task-to-Day-Plan bridge, server-side Canvas grades D1 cache (`?cached=1`) + cron new-grade push (`runCanvasGradesSync`), Vite 8 config cleanup; migration `0014_canvas_grades_cache.sql` applied remote. Backup: `ritim-yedek-0014-CANVAS-CACHE-ONCESI-2026-12-15.sql`. | `b36b1c8a-0d2a-4660-ac2e-87714aceada2` | `865359bf-7ec0-4c4f-bae5-f2ff4ba6e30f` |
| 2026-12-15 | Past exam filtering (collapsed past dates `<details>` in Courses, week-only past check in `exams.ts`), Canvas grades persistent IndexedDB/memory cache + stale-while-revalidate + parallel Canvas fetch (`canvas-grades-cache.ts`, `GradesView.tsx`, `worker/canvas-grades.ts`), and UI/i18n QA fixes (narrow-desktop bell badge, Inventory/Projects `<h1>`, mobile modal eyebrow, `.demo-banner` styles, EN `%` formatting, mobile Grades/Academic tables, Settings grid & preview link, `.segmented` contrast, Notes sticky rail & toolbar alignment, mobile FAB footer clearance, `document.title` & low-stock singular); no migration. Backup: `ritim-yedek-ARAYUZ-NOTLAR-ONCESI-2026-12-15.sql`. | `865359bf-7ec0-4c4f-bae5-f2ff4ba6e30f` | `3f6aeeb6-b3bb-42ef-a25e-99a581e3e2dd` |
| 2026-12-14 | Courses follow-up fixes: isolate `.sched-day-lane` stacking context under sticky time axis, persistent `sr-only` `aria-live="polite"` region in `WeeklyScheduleModal`, restored collapsed-preview test for `AcademicCalendarCard`; no migration. Backup: `ritim-yedek-DERSLER-TAKIP-ONCESI-2026-12-14.sql`. Commits `f6d5f38`, `0a4fc91`. | `3f6aeeb6-b3bb-42ef-a25e-99a581e3e2dd` | `56fc3536-9090-450f-9443-b0b97d35dc41` |
| 2026-12-14 | Courses mobile redesign review fixes: AcademicCalendarCard stays open after first save, Istanbul live clock refresh, visible half-day/make-up notices strip, WCAG AA contrast (>= 4.5 across all 7 palettes), safe-area/sticky timetable grid, lazy `WeeklyScheduleModal`, stale photo filter recovery; no migration. Backup: `ritim-yedek-DERSLER-INCELEME-ONCESI-2026-12-14.sql`. Commit `8c4fc82`. | `56fc3536-9090-450f-9443-b0b97d35dc41` | `ef8aed95-384f-4ad9-8f3d-6dba287aa582` |
| 2026-12-14 | Compact Courses & calendar mobile redesign: single-tap fullscreen timetable modal (`WeeklyScheduleModal.tsx`, `schedule-grid.ts`), Lecture Photos moved near top with mobile-collapsible gallery, collapsible single-row My Courses & Academic Calendar `<details>` cards; no migration. Backup: `ritim-yedek-DERSLER-MOBIL-ONCESI-2026-12-14.sql`. Commit `ec93433`. | `ef8aed95-384f-4ad9-8f3d-6dba287aa582` | `8cdd64fe-da6d-4a82-9a7d-edc434d3493c` |
| 2026-12-14 | Syllabus MCP write tools (`update_syllabus_week`, `update_syllabus_course`, `delete_syllabus_item` with `userConfirmed` + `destructiveHint`, `worker/mcp-syllabus-write.ts`); no migration. Backup: `ritim-yedek-IZLENCE-MCP-YAZMA-ONCESI-2026-12-14.sql`. Merge commit `5d5a472`. | `8cdd64fe-da6d-4a82-9a7d-edc434d3493c` | `4eacfa1b-a395-4ba3-949b-2cd7d75affc8` |
| 2026-12-14 | Course syllabus panel in Not durumu (`TrackerState.syllabi`, unsaved drafts kept per course) + read-only MCP `get_syllabus`; AI suggestion weekday names recomputed from dates (`src/lib/weekday-text.ts`); no migration. Backup: `ritim-yedek-IZLENCE-ONCESI-2026-12-14.sql`. Merge commit `0d94492`. | `4eacfa1b-a395-4ba3-949b-2cd7d75affc8` | `d16f7087-4aad-4e7a-9c59-25ba002fd795` |
| 2026-12-13 | iOS Safari: bottom tab bar and Spark button no longer drawn mid-screen (phone shell locks the document, scrolls inside `.app-shell > .main`, resets stray document scroll on focusout / visualViewport resize); no migration. Backup: `ritim-yedek-IOS-TABBAR-ONCESI-2026-12-13.sql`. Commit `ace0f9b` (branch `fix/ios-fixed-tabbar`). | `d16f7087-4aad-4e7a-9c59-25ba002fd795` | `5c816cae-083c-46cd-80af-1be0a537dcd2` |
| 2026-12-12 | Morning digest lists offline Canvas assignments (on_paper / none / external_tool) as "yaklaşan" instead of to-submit; no migration. Backup: `ritim-yedek-2026-12-12-pre-offline.sql`. Commit `9166585`. | `5c816cae-083c-46cd-80af-1be0a537dcd2` | `a460b97d-9d48-4bfa-bace-476d6600fc07` |
| 2026-12-12 | Morning digest push, Canvas announcement scan into the suggestion queue, health line; migration `0013` applied remote; second cron `30 * * * *`. Backup: `ritim-yedek-2026-12-12-pre0013.sql`. Commit `186c8f0`. | `a460b97d-9d48-4bfa-bace-476d6600fc07` | `52c553b4-39ad-4234-9bf1-d50b88018b92` |
| 2026-12-12 | Focus window opens faster (title set in `theme.js` before first paint, MiniFocus chunk preloaded, compact loading clock; helper polls every 100 ms); no migration. Backup: `ritim-yedek-ODAK-HIZ-ONCESI-2026-12-12.sql`. Commit `563c6bc`. | `90850e8f-af11-4282-9517-bb5934748ad8` | `93f079bf-79a2-453f-9850-a05ed63fef8c` |
| 2026-12-12 | Focus window moves to its own path `/odak` (Edge kept one size for it and the main window); no migration. Backup: `ritim-yedek-ODAK-YOL-ONCESI-2026-12-12.sql`. | `52c553b4-39ad-4234-9bf1-d50b88018b92` | `90850e8f-af11-4282-9517-bb5934748ad8` |
| 2026-12-12 | Kıvılcım mini-player Focus window (`/?bolum=odak&pencere=mini`, lazy `MiniFocus`; helper hotkey Win+Alt+O); no migration. Backup: `ritim-yedek-ODAK-PENCERESI-ONCESI-2026-12-12.sql`. Commit `8b853a9`. | `93f079bf-79a2-453f-9850-a05ed63fef8c` | `722ddb59-3da9-4c40-ac3a-896bdecc5d7f` |
| 2026-12-12 | Display name back to Ritim (`r.` icons, manifest `?v=ritim-2`, desktop `Ritim.lnk`, MCP server `ritim-tracker-mcp`), diary opens the shown day + day rollover, `.table-scroll` containing block (iPhone Academic tab zoom-out); no migration. Backup: `ritim-yedek-RITIM-ADI-ONCESI-2026-12-12.sql`. Commit `e0c512a`. | `722ddb59-3da9-4c40-ac3a-896bdecc5d7f` | `46fde6ec-d0ae-480f-84b4-e01bd2663de7` |
| 2026-12-12 | Academic status tab + academic calendar (`src/academic/`, `TrackerState.academic` / `academicCalendar`), MCP `get_academic_status`, `get_ai_notes`, `get_academic_calendar`; no migration. Backup: `ritim-yedek-AKADEMIK-ONCESI-2026-12-12.sql`. Commit `73f86d7`. | `46fde6ec-d0ae-480f-84b4-e01bd2663de7` | `e52a158b-3dda-40d4-9a62-74bc20330428` |
| 2026-12-11 | Read-only Canvas LMS MCP tools (`list_canvas_courses`, `get_canvas_grades`, `list_canvas_upcoming`, `list_canvas_announcements`); new `CANVAS_BASE_URL` var + `CANVAS_TOKEN` secret; no migration. Backup: `ritim-yedek-CANVAS-ONCESI-2026-12-11.sql`. Commit `a24293d` (deployed from identical working tree). | `a3a40129-88f2-4d21-9195-2a7f7a97b089` | `230b583f-0d82-4379-88e5-0bcbd93c092b` |
| 2026-12-11 | Grades tab (`src/grades/`, `TrackerState.gradebook`), `GET /api/canvas/grades`, MCP `get_grades`; no migration. Backup: `ritim-yedek-GRADES-ONCESI-2026-12-11.sql`. Commit `4cfe9c5` (deployed from identical working tree). | `e52a158b-3dda-40d4-9a62-74bc20330428` | `a3a40129-88f2-4d21-9195-2a7f7a97b089` |
| 2026-12-11 | MCP habit / daily-record tools (`list_habits`, `get_habit_logs`, `get_daily_records`, `log_habit`, `add_daily_entry`, `append_day_note`); no migration. Backup: `ritim-yedek-MCP-ALISKANLIK-ONCESI-2026-12-11.sql`. Commit `d3bcc70` (deployed from identical working tree). | `230b583f-0d82-4379-88e5-0bcbd93c092b` | `f3c293df-175f-4726-9c6f-ee968b7722de` |
| 2026-12-10 | Refactor & hardening (R2 media backup manifest, i18n domain split, `Tracker.tsx` split, smoke CI fix, wrangler/happy-dom/vite bumps); no migration. Backup: `ritim-yedek-2026-12-10-refactor-sonrasi.sql`. Commit `7f60885`. | `f3c293df-175f-4726-9c6f-ee968b7722de` | `61d23040-c2d1-461b-bb97-38b3467d38a4` |
| 2026-12-10 | Spark space picker + bidirectional link; no migration. Backup: `ritim-yedek-SPARK-BAG-ONCESI-2026-12-10.sql`. Commit `e2c275b`. | `61d23040-c2d1-461b-bb97-38b3467d38a4` | `604af716-3f57-44b2-be0f-b942468dbdfc` |
| 2026-12-09 | Project & Focus Hub + low-stock visibility toggle; no migration. Backup: `ritim-yedek-PROJE-ODAK-ONCESI-2026-12-09.sql`. *(Pre-`20174af0` rollback requires JSON export first.)* | `20174af0-8066-4a16-9791-b5d5a3de33c3` | `5cdebfba-67ac-4636-8401-77180e7e6b8a` |
