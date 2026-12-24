# Task: Fix every 2026-12-24 audit finding  Branch: claude/funny-cerf-t3gx8y  Planner: Claude Code

## Goal
Close K1-K2, O1-O10, D1-D9, the UI suggestions and the agent roadmap from the 2026-12-24 audit. The user asked for all of it at
once ("hepsini yap", no questions, permissions given in advance); the same agent plans and implements.

## Scope
- Touch: `src/`, `worker/`, `scripts/`, `tests/`, `docs/STATUS.md`, `docs/DEPLOY.md`, `wrangler.example.jsonc`, `package.json` (zod only).
- Do not touch: applied migrations, live Cloudflare resources, crons on live, `docs/KOMUTLAR.md`. No deploy, no `--remote`, no PR.
- Existing tests are never deleted or weakened; each package is its own commit.

## Steps
1. **K1 + O4:** offline notes client (cache read, outbox write) like `src/lib/inventory-offline.ts`; per-tab crash drafts in IndexedDB
   recovered into the outbox at start; honest "kept on this device" status.
2. **K2 + O5:** one `src/lib/limits.ts`; a note that can be saved can be restored; settings size shown with a warning.
3. **O2, O3, O9:** reconnect IndexedDB before and after memory mode; Web Lock around the outbox run plus atomic queue updates; cap
   uploaded media copies.
4. **O1, D1, D7:** `worker/state.ts`; revision check before sending the full state; raw JSON joins; field list derived from the schema.
5. **O6, O7, O8, D2, D4, D5, D6:** grade push retry, safe diagnostics, chunk-load recovery, no personal data in code, small guards.
6. **O10:** restore race guard and an R2 restore script.
7. **D3 + UI 1-8:** one dialog trap, labelled/grouped navigation, settings sections, 11 px minimum text, palette colors, calmer Today.
8. **D9:** zod 4 in its own commit, only if every check stays green.
9. Roadmap: shared helpers, split the largest screens where a clean seam exists, shorten `docs/STATUS.md`.

## Done when
- `npm test`, `npm run build`, `npm run test:smoke` pass on Node 24, with new tests for K1, K2, O1, O2, O3, O6 and O8.
- `docs/handoff/REPORT.md` lists what was done, what was not and what the user must do before deploying.
