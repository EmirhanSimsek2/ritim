# Task: Bring the 2026-12-24 audit fixes onto current main  Branch: claude/audit-fixes-rebased  Planner: Claude Code

## Goal
`main` was rewritten and moved on (live `e4ebbb32`) while the fixes were built on an old copy. Move them over without losing live features.

## Scope
- Keep main's navigation, My day, Settings and dialogs. Take only the fixes that do not redesign a screen.
- No migration. No deploy without a backup.

## Steps
1. Cherry-pick the data-safety and Worker commits; port main's sleep fields and derived block ids into `worker/state.ts`.
2. Take `restore:media`, the settings size line and the palette colors from the UI commit; then zod 4.

## Done when
- `npm test`, `npm run build`, `npm run test:smoke` pass and `git diff origin/main -- migrations` is empty.
