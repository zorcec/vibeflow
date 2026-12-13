---
"@vibeflow-tools/cli": patch
---

`agents remove` refuses to delete a streaming agent again.

The command decided "is this agent streaming?" by reading `getStreamStore()`, and that store is only ever created inside `createStreamSockets` — i.e. inside the process that runs the board. A `vibeflow agents remove` invocation is a *different* process, so it always saw zero live sockets: the "stop it first" refusal was unreachable in production and a streaming agent was removed without a word while its harness kept writing to a row that no longer existed. The hosted surface refuses the same act with `409 AGENT_STREAMING`.

Presence is now asked of whoever actually knows — the board process first-hand, otherwise the board itself over its own `/api/v0/agents` roster (the same route and the same computation the Team panel uses), and the four copies of that computation became one (`core/agents/presence.ts`). The rule the command now obeys: **"I cannot tell" is never "not streaming"**. When no board answers, the removal is refused with the origin it tried and both ways out — start the board (`vibeflow serve`), or `--force` to remove anyway (which reports `forcedWithoutPresence` in `--json`, so a script cannot read "removed" as "it was idle"). A forced removal still refuses an agent the board reports as live — `--force` is for unknown presence, not for streaming.

`agents list` asks the same question now, so its live column is correct outside the board process too (a read degrades to "nobody live" when no board answers; the destructive act does not).
