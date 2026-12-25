# Task: "I dropped this course" in Academic status  Branch: claude/drop-course  Planner: Claude Code

## Goal
The user marks a course in progress as dropped. The term counts as F and its Canvas grades send no notification, without a config file.

## Scope
- `src/academic/`, `src/lib/academic*.ts`, `worker/canvas-grades.ts`, TR/EN strings, tests. No migration.

## Steps
1. Optional `dropped` flag on the attempt; `dropCourse` / `undoDrop`; import and editor keep it.
2. Row control with one confirmation and an undo.
3. Grade sync records grades of dropped courses silently.

## Done when
- All checks pass and undoing the drop does not send old grades.
