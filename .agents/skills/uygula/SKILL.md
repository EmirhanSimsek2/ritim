---
name: uygula
description: Implement docs/handoff/TASK.md and write docs/handoff/REPORT.md (Implementer role). Use only when the user types /uygula.
argument-hint: [extra notes]
disable-model-invocation: true
---
Act as the **Implementer** of the Handoff protocol in `AGENTS.md`.
Do `docs/handoff/TASK.md`; any text the user typed after the command is an extra note.
If `TASK.md` ends with a `## Review fixes` section, the rest is already done: do only those fixes, list them under
`Changed` in the new report, then delete that section from `TASK.md`.
Run the checks `AGENTS.md` and the task require, then overwrite `docs/handoff/REPORT.md` in the format `AGENTS.md` gives.
Do not commit or push unless the user asks. Reply in Turkish with the report's Özet.
