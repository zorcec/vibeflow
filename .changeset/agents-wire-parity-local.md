---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/shared": patch
---

The local board's agent API now answers the same contract as a linked board: one field set, one status per refusal, one row order.

- **A blank name is a validation refusal, not a conflict.** `{"name":"   "}` used to answer `409 AGENT_NAME_TAKEN` — a status that says someone else has it, for a request that collided with nothing. It now answers `422 AGENT_NAME_INVALID`, and `409 AGENT_NAME_TAKEN` is left to real collisions. The status for every refusal code is decided in one place, so no route can pick its own, and `vibeflow agents add` / `agents run` report the same code with a hint that names the actual fix.
- **Row order is fixed: front door first, then name.** The Team panel used to reorder the same board depending on where it ran — alphabetical on a local board, by insertion on a linked one. The orchestrator now leads (it is the board's front door, a routing decision rather than a row like the others), then every other agent by name, case-insensitively.
- **One field set for list, create and update.** `notificationFilter` used to be present on `GET` and absent on `POST` for the same agent; every response is now built by one builder.
- The published API contract and examples were regenerated to match, and the `create-worker` example no longer claims a created worker is woken — a worker is created muted by role.
