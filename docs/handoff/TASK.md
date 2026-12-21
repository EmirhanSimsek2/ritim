# Task: Surface note conflicts, log server errors, split MCP delete scope, fix flaky test  Branch: fix/audit-first-batch (create from main)  Planner: Claude Code

## Goal
Four independent fixes from the 2026-12-22 audit: no silently hidden note edits (K1), diagnosable production errors (K3),
an honest OAuth consent page with a separate delete permission (K4), and a stable test suite (O1).

## Scope
- Touch: `src/lib/sync.ts`, `src/components/SyncFailures.tsx`, `src/components/SettingsView.tsx` (sync prop type), `src/sync-failures.css`,
  `src/tracker/useNotificationCenter.ts`, `src/Tracker.tsx` (line ~133 wiring only), `src/lib/notifications.ts`, `worker/index.ts`,
  `worker/devices.ts`, `worker/mcp.ts`, `worker/mcp-oauth.ts`, `worker/mcp-syllabus-write.ts`, `src/components/McpSettings.tsx`,
  matching `src/i18n/{tr,en}` files, `wrangler.example.jsonc` and `wrangler.jsonc` (`observability` only), related tests.
- Do not touch: migrations, crons, `NotesView.tsx`, inventory conflict UI, offline note support (separate task). No deploy, no push.

## Steps
1. **K1:** `sync.ts:560` lists only `failed` entries, so a `note-put`/`note-delete` parked as `conflict` (`sync.ts:325-333`, `348-350`) is
   never shown. Add a `noteConflicts()` engine method (seq, kind, local title, server title or null, error).
2. In `SyncFailures`, show them with "Use server version" (`resolveConflict(seq,'server')`) and, for `note-put`, "Keep mine as a copy"
   (`'copy'`, then `flush({ force: true })`). Render when either list is non-empty. "Use server version" discards the local text: confirm inline first.
3. Count note conflicts in the notification bell with their own text and make it open Settings. Do not count inventory conflicts
   (they already have UI in `InventoryView.tsx:564`), so do not use `status.conflicts` directly.
4. **K3:** In `worker/index.ts`, bring the routes at 125-137 under the same error handling as the main `try` (144-649). Unexpected errors:
   `console.error` with method, pathname, error name and a random request id; return the id in the 503 body. Never log query strings,
   bodies, headers, tokens or error messages that may hold user data. Keep existing status codes and `code` values.
5. Set `observability.enabled` to `true` in both wrangler files (`wrangler.jsonc` is gitignored; mention it in REPORT).
6. **K4:** Add scope `mcp-delete` (`devices.ts:15`, `mcp-oauth.ts:13,127,143`, `mcp.ts:74,642-645`). Scopes are stored as text: no migration.
   Move `delete_syllabus_item` (`mcp-syllabus-write.ts:219`) to it. Tokens with only `mcp-append` must neither list nor call it.
7. On the consent page (`mcp-oauth.ts:230-262`), replace the false sentence at 241 with text matching the granted scopes. Clients may request
   every advertised scope, so grant `mcp-delete` only if the user ticks an unchecked-by-default checkbox; enforce this in the POST handler (281).
8. In `McpSettings.tsx:89`, add a separate, unchecked "allow deleting" option, available only when append is on.
9. **O1:** In `tests/notes-projects-hardening.test.mjs:246`, replace the fixed 40 ms wait with polling the outbox until the `media-delete`
   entry appears (`waitFor`, `tests/smoke/harness.mjs:14`, or an equivalent small helper). Do the same for the other fixed waits in that file only.

## Done when
- New tests: hidden note conflict is listed and both choices work; inventory conflicts are not double counted; a throwing `/mcp` or
  `/api/mail-ingest` returns 503 and logs no sensitive data; `mcp-append` cannot delete, `mcp-delete` can; unticked consent never grants it.
- Existing delete tests in `tests/mcp-syllabus-write.test.mjs` may only change the token scope; do not weaken their assertions.
- `npm test` passes twice in a row with 0 failures; `npm run build` and `npm run test:smoke` pass.
- UI (user checks): Settings › Sync shows a note conflict with both buttons; MCP settings and consent page show the delete option unticked.
