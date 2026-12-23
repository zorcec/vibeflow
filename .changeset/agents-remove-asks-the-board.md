---
"@vibeflow-tools/cli": patch
---

`agents remove` refuses to delete a streaming agent again.

The check used to ask only the process running the command, so it always saw zero live sockets: the "stop it first" refusal never fired and a streaming agent could be removed while its harness kept writing to a row that no longer existed.

Presence is now asked of the board — the board process itself, or the board's own agent roster — and the rule is that **"I cannot tell" is never "not streaming"**. When no board answers, the removal is refused with the origin it tried and both ways out: start the board (`vibeflow serve`), or `--force` to remove anyway (which reports `forcedWithoutPresence` in `--json`). A forced removal still refuses an agent the board reports as live — `--force` is for unknown presence, not for streaming.

`agents list` asks the same question, so its live column is correct outside the board process too (a read degrades to "nobody live" when no board answers; the destructive act does not).
