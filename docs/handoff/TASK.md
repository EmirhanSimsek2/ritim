# Task: Stop losing or misdating course announcements (audit K1–K5)  Branch: claude/announcement-criticals  Planner: Claude Code

## Goal
Cancellations, corrections and exam times from mail and Canvas reach the user with the right date, and a broken
Zimbra → Gmail forward becomes visible.

## Scope
- Touch: `src/lib/{mail-suggestions,canvas-announcements,weekday-text,mail-actions}.ts`, `worker/{mail-ingest,canvas-sync,job-status,mcp}.ts`,
  `src/tracker/useMailSuggestions.ts`, `src/components/{MailSuggestionsCard,MailSyncSettings}.tsx`, TR/EN i18n, tests, new `migrations/0016_*.sql`.
- Do not touch: push delivery, reminders, digest, scan hours, dropped-course filter, date ranges, card layout (later packages O*/D*).

## Steps
1. **Fixtures first:** `tests/fixtures/announcements.mjs` with 15–20 real-style texts and expected results. The repo is public: no names,
   student numbers, e-mail addresses or URLs. Include "no lecture for this week", "We will not have a class today", "there will be no regular
   class", "tomorrow's class … will be held online", a postponed quiz, a paper review, "Tomorrow we'll have our last quiz".
2. **Migration 0016:** `mail_suggestions` gets nullable `start_time` and `content_hash`; seed `job_status` row `mail` with
   `MAX(created_at)` of the `source='mail'` suggestions (no row when there are none).
3. **K1 cancellations:** widen `CANCEL_RE` (`mail-suggestions.ts:115`) for the fixture wordings. Canvas items skip the `no_academic_signal` exit and
   go to the AI (its own budget still applies). `keepCanvasSuggestion`: only kind `exam` is skipped for a same-day listed exam; an undated
   cancellation is kept when posted within the last 2 days, and `startDate` stays null (do not invent a day).
4. **K2 time:** add `startTime` ("HH:mm" or null) to the AI prompt/schema, `ExtractedMailSuggestion`, `mailSuggestionSchema` (default null), INSERT
   and list columns. Invalid time, or time without a date → null. If the AI gives none, use the text's time only when there is exactly one.
   Show it on the card; `openExamFromMail` passes `time`, and `kind: 'assignment'` for deadlines. MCP `add_exam` accepts optional `time` and
   `kind`, validated by `examSchema`.
5. **K3 corrections:** same sender + subject within 48 h is a repeat only if the hash of the normalised body also matches. Rows with a null
   `content_hash` keep today's rule. The existing "same body" copies must still collapse to one card.
6. **K4 dates:** mail `referenceDate` = Istanbul day of `receivedAt` (today if it is in the future); urgency still compares with today. Export
   `nearestYear` from `weekday-text.ts` and use it instead of `inferYear`.
7. **K5 health:** record job `mail` only for a non-empty ingest, inside the existing final batch; the heartbeat keeps writing only
   `last_used_at`. `readJobStatuses` returns `mail`. The mail settings card shows "Son gerçek mail" apart from "Son bağlantı" and, after 7 days
   without mail, a hint to check the Zimbra forward, the Gmail filter and Spam. No row → no warning.

## Done when
- `npm test`, `npm run build` and `npm run test:smoke` pass; no existing test is weakened (only the same-day/undated expectations of K1 may change).
- New tests cover every fixture and: exam cancelled on its listed day is kept; "Re:" with a new date opens a second card; mail received 23:50 and
  processed after midnight; "28 Aralık" read on 2027-01-04 → 2026-12-28; heartbeat leaves the last real mail time unchanged; `add_exam` with a time.
- An ingest of 10 new mails stays within 50 D1 queries (`sqliteD1({ maxQueries: 50 })`).
- Release order (`docs/DEPLOY.md`): D1 backup → remote migration 0016 → deploy. Visible result: a new exam card shows its time and the form opens with it.
