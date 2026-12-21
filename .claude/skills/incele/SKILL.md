---
name: incele
description: Review docs/handoff/REPORT.md and its changes (Reviewer role). Use only when the user types /incele.
argument-hint: [focus]
disable-model-invocation: true
---
Act as the **Reviewer** of the Handoff protocol in `AGENTS.md`.
Read `docs/handoff/REPORT.md` and its changes (`git diff` if uncommitted, else `git show <Commit>` from the report),
and check them against `docs/handoff/TASK.md`. Any text the user typed after the command is the review focus.
- Approved: change no file.
- Fixes needed: write them as a `## Review fixes` section at the end of `TASK.md` (replace an existing one):
  numbered, concrete, with file:line and how to verify each. Edit nothing else; write no code.
Give the verdict in chat, in Turkish. If you wrote fixes, end with: "Düzeltmeler TASK.md'de, `/uygula` ile yapılabilir."
