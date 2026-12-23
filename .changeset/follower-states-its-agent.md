---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/api-core": minor
---

**A muted agent's follower is now actually muted**, and `list_agents` answers on a linked board.

`vibeflow notifications --follow` now says which agent it is reading for — `$VIBEFLOW_ACTOR`, the same identity `claim_next_task` and `tasks --mine` use — so a muted agent's follower is refused with `NOTIFY_DISABLED` and a line naming the agent and the change that ends the mute; the follower keeps retrying every 60 seconds instead of looping. With no identity set, nothing is sent and the read stays anonymous. A local board enforces the same rule from `.vibeflow/agents.json`.

`list_agents` now reads the project's own board — the linked board when the project is linked, the local file otherwise — and returns the same rows, the same computed `live` and the same `frontDoor`. An offline agent is still listed with `live: false`: presence never filters the roster. `delegate_task` validates its target against that same roster before it writes, so a name from a stale local list no longer assigns a ticket to nobody; a board that cannot be read is a refusal, never an empty roster.
