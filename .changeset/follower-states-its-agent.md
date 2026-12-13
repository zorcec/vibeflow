---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/api-core": minor
---

The CLI reaches the hosted surface: the follower says who it is, and `list_agents` gets its online half.

**A muted agent's follower is now actually muted.** The hosted feed refuses `409 NOTIFY_DISABLED` for a row with `notify = false` — but only when the request says WHICH agent it is, and the shipped follower said nothing, so a muted agent read the feed anonymously and the mute never applied in production. `notifications --follow` now sends `X-Vibeflow-Agent: <board identity>` on its online read: `$VIBEFLOW_ACTOR` (the value `claim_next_task` and `list_tasks {mine}` already use), never the echo identity `pi-<pid>`, which names no row. With no identity set, no header is sent — an anonymous read stays anonymous. The refusal is now printed as the board wrote it: one line naming the muted agent and the exact PATCH that ends the mute, then the shipped 60 s terminal retry (the code is `NOTIFY_DISABLED`, so it never becomes a tight loop). The local twin enforces the same rule from `.vibeflow/agents.json`, with no header, so a muted agent's local follow prints the same sentence.

**`list_agents` answers on a hosted board.** It was declared CLI-only because its only backend was `.vibeflow/agents.json`; it now reads the project's OWN board — `GET /api/v0/agents` when the project is linked, the file otherwise — and returns the same rows, the same computed `live` and the same `frontDoor` on both. It is out of `CLI_ONLY_MCP_TOOLS`, so the hosted surface declares it. Nothing is invented: no "working on X", no last-seen — only the row and a socket-backed `live`. An OFFLINE agent is still listed, as `live: false`: presence is computed at read time and never filters the roster, because dropping a colleague who is not running this second would make the delegation below refuse a real teammate.

`delegate_task` validates its target against that same roster before it writes, so a name from a stale local registry no longer assigns a hosted ticket to nobody. A board that cannot be read is a refusal, never an empty roster that reads as "no agents".
