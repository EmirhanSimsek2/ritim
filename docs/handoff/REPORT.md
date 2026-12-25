# Report: "I dropped this course" in Academic status  Branch: claude/drop-course  Commit: see `git log -1 -- src/academic/DropCourseControl.tsx`  Implementer: Claude Code

## Özet
Akademik durum'da devam eden dersler için "Dersi bıraktım" seçeneği eklendi. Dönem F olarak işlenir, dersin Canvas notları
bildirim göndermez ve işlem geri alınabilir. Migration yok.

## Changed
- `src/lib/academic-schema.ts`, `academic.ts` — optional `dropped` on an attempt; `isDropped`, `dropCourse`, `undoDrop`.
- `src/lib/academic-parse.ts`, `AcademicCourseEditor.tsx` — import and manual edit keep the mark; an official other grade wins.
- `src/academic/DropCourseControl.tsx`, `CurriculumTable.tsx`, `AcademicView.tsx`, `academic.css`, i18n — row control and status.
- `worker/canvas-grades.ts` — dropped courses are recorded as seen without a push; `CANVAS_IGNORED_COURSES` still works.
- `worker/mcp-academic.ts` — `dropped` in `get_academic_status`.

## Verification (Node 24)
- `npm test`: 1070 tests, 1069 passed, 0 failed, 1 skipped. `npm run test:smoke`: 35 passed, 0 failed. `npm run build`: passed.

## Senin deneyeceklerin
1. Okul › Akademik durum › EE101 satırında "Dersi bıraktım", sonra "Evet, bıraktım": durum "Bıraktı (F)" olmalı.
2. GANO değişmemeli (önceki not da F). "Bırakmayı geri al" dersi yeniden "Alıyor" yapar.

## Risks / open questions
- Dropping a course taken for the first time lowers the computed GPA before the official transcript does; the mismatch note may show.
- Once EE101 is marked, `CANVAS_IGNORED_COURSES` is no longer needed.

## Next step
User: mark EE101 as dropped on live.
