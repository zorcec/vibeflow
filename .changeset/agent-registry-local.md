---
"@vibeflow-tools/cli": minor
---

The local board can now hold agents, and its front door is a decision.

A board's agents used to be an inference — whichever sockets happened to be connected, whichever name a chat resolved to. They are now rows in `.vibeflow/agents.json`, exposed by the local board at `/api/agents` in exactly the shape the hosted board serves, so the same panel and the same header chip can render both.

- `vibeflow agents list` shows every agent, who is live right now, and the front door.
- `vibeflow agents add --name <name> [--role orchestrator] [--notify off]` registers one. Names are identifiers, so a second "Ana" — in any casing or spacing — is refused with the reason instead of quietly splitting your routing.
- `vibeflow agents promote <name>` moves the front door, demoting the current orchestrator in the same write: never two, never none.
- `vibeflow agents remove <name>` takes an agent out and returns its tickets to the pool. An agent that is streaming is refused — stop it first.
- `vibeflow agents front [<name> | --clear]` sets or shows the front-door seed the registry later replaces.

Presence is never stored: a row with no socket reads offline, and there is no last-seen that outlives a crash.
