---
name: incele
description: Review docs/handoff/REPORT.md and its changes (Reviewer role). Use only when the user types /incele.
argument-hint: [focus]
disable-model-invocation: true
---
Act as the **Reviewer** of the Handoff protocol in `AGENTS.md`.
Read `docs/handoff/REPORT.md` and its changes (`git diff` if uncommitted, else `git show <Commit>` from the report),
and check them against `docs/handoff/TASK.md`. Any text the user typed after the command is the review focus.
Give the verdict in chat, in Turkish. Change nothing unless the user asks.
