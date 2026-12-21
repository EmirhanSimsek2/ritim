# Report: Surface note conflicts, log server errors, split MCP delete scope, fix flaky test  Branch: fix/audit-first-batch  Commit: 5359b82  Implementer: Antigravity (first round), Claude Code (review findings)

## Özet
İki inceleme önerisi de uygulandı. OAuth onay ekranı ve MCP ayarları artık ekleme izninin ders izlencesini de değiştirebildiğini açıkça söylüyor; ARCHITECTURE.md `mcp-delete` yetkisini doğru anlatıyor. İlk turdaki dört düzeltmenin (not çakışması, hata logları, silme yetkisi, kararsız test) davranışı değişmedi.

## Changed
Review findings:
- 1 applied — `worker/mcp-oauth.ts` builds the consent notice from the requested scopes and names the syllabus fields `mcp-append` can overwrite; `mcp.allowAppendLabel` / `mcp.scopeHint` in `src/i18n/{tr,en}/settings.ts` say the same; `tests/mcp-oauth.test.mjs` asserts read-only, append and append + delete pages.
- 2 applied — `docs/ARCHITECTURE.md` (scope list, Remote MCP, syllabus write tools) now documents `mcp-delete`.

Found in the browser check:
- `src/workspace.css` (`flex: none`) and `worker/mcp-oauth.ts` (`box-sizing`) — phone layout: checkboxes no longer shrink, consent card no longer overflows.

First round (unchanged):
- `src/lib/sync.ts`, `src/components/{SyncFailures,SettingsView}.tsx`, `src/sync-failures.css` — `noteConflicts()` and conflict UI: confirmed server overwrite, or keep a copy and flush.
- `src/lib/notifications.ts`, `src/tracker/useNotificationCenter.ts`, `src/i18n/{tr,en}/{settings,academics}.ts` — bell entry for note conflicts only; inventory conflicts excluded.
- `worker/index.ts`, `wrangler.example.jsonc`, `wrangler.jsonc` (gitignored) — all routes under one `try/catch`, log without user data plus `requestId` in the 503 body, `observability.enabled: true`.
- `worker/{devices,mcp,mcp-oauth,mcp-syllabus-write}.ts`, `src/components/McpSettings.tsx` — `mcp-delete` scope, unticked consent checkbox enforced on POST, separate option in settings.
- `tests/*` — polling instead of fixed waits in `notes-projects-hardening.test.mjs`; coverage for all four fixes.

## Verification
- `npm test`, twice in a row: 897 passed, 0 failed each time.
- `npm run build`: passed.
- `npm run test:smoke`: 22 passed, 0 failed.
- Live browser, at the user's request (local Worker, empty throwaway D1): real 409 conflicts for two edits and one delete appear in the bell and Settings; cancel, server version and keep-a-copy all give the right local, queue and server state. MCP delete option is unticked, hides with append and stays unticked. Consent approved unticked: no `delete_syllabus_item`; approved with `allow_delete`: tool present.

## Senin deneyeceklerin
- Deploy sonrası gerçek MCP istemcini yeniden bağlayıp onay sayfasını kontrol et (yerelde sahte istemciyle denendi).

## Risks / open questions
- After deploy, existing MCP connections can no longer delete syllabus items until re-authorised with `mcp-delete`.
- `wrangler.jsonc` is gitignored: its `observability` change is not in the commit and takes effect only on deploy.

## Next step
Push the branch and open a pull request when the user asks.
