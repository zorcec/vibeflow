---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/shared": patch
---

The local board's `/api/v0/agents` now answers one contract with the hosted board: one field set, one status per refusal, one row order.

A parity probe compared the two surfaces with the same requests and found five differences, all on the local side (ADR-0008 item 6 — *one contract, both surfaces*). Three of them are this change; `notificationFilter` had already landed with the board filter.

- **A blank name is a VALIDATION refusal, not a conflict.** `{"name":"   "}` answered `409 AGENT_NAME_TAKEN` — a status that says "someone else has it" for a request that collided with nothing. It now answers `422 AGENT_NAME_INVALID`, a code of its own in the shared `AGENT_ERROR_CODES`, and `AGENT_NAME_TAKEN` (409) is left to real collisions. The status for every refusal code is decided once, in `AGENT_ERROR_STATUS`, so a route cannot pick its own. `vibeflow agents add` and `agents run` report the same code with a hint that names the actual fix.
- **The row order is the contract: front door first, then name.** The Team panel used to reorder the same board depending on where it ran — local sorted alphabetically, hosted by insertion, and neither was written down. `compareAgentsForList` now states it: the orchestrator leads (it is the board's front door, a routing decision rather than a row like the others), then every other agent by name case-insensitively and locale-independently, so two hosts cannot page one board differently.
- **One field SET, enumerated once.** `AGENT_WIRE_FIELDS` plus `serializeAgentRow` are the single builder for a listed, created and updated agent. Create used to answer the raw stored row plus `live`, so `notificationFilter` was present on `GET` and absent on `POST` for the same agent. The set is pinned against the schema in both directions, so the next field cannot land on one surface only.
- The v0 contract, OpenAPI document, route registry, examples and parity table were regenerated from `docs/api/v0-contract.json` (a `blank-name` conformance case pins 422 + `AGENT_NAME_INVALID`), and the `create-worker` example no longer claims a created worker is woken — a worker is created muted by role.

The hosted half has adopted the same contract (private `09c63e6a`): it answers `422 AGENT_NAME_INVALID` for a blank name and sorts through `compareAgentsForList`, so the parity probe now reports 9 same, 0 different — no divergence remains (ticket broce76v).
