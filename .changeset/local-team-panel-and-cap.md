---
"@vibeflow-tools/ui": minor
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

The local board gets the Team panel — shared with the hosted board — and a local team of one orchestrator + one worker.

The panel already existed, but only in the private web app, so on a local board the Watching badge's popover was the *only* roster and one of exactly two chat launchers. It is now ONE component in `packages/ui` (ADR-0008 item 6), presentational as before: `TeamPanel` plus `useAgents`/`TeamAgent`/`TeamRefusal` moved out of the private dashboard with identical props and the same `/api/v0/agents` endpoint. The local board renders it from a new header **Team** button (roster, 1-1 chat, notify, promote, remove — the same acts as hosted). The only per-host difference is a new optional footer slot: the local board fills it with one line pointing at `app.vibeflow.tools`, and the hosted board passes nothing, so both render the identical panel.

**The local cap: `LOCAL_TEAM_FULL`.** A local board runs one orchestrator + one worker (`LOCAL_TEAM_MAX_AGENTS`). The third agent is refused in the local registry writer (`addAgent`, which the local `POST /api/v0/agents` goes through) — never in the panel, which offers and lets the board refuse — with a named code added to the shared `AGENT_ERROR_CODES`/`AGENT_ERROR_STATUS` (409, like every "the board is already in that state" refusal). The message names the cap AND the way out: remove a row, or run a bigger team on a hosted board.

**Grandfathering is part of the rule, not a migration.** The cap refuses a NEW addition only: a registry that already holds three agents keeps all three, lists all three and refuses a fourth — proven with a seeded three-row board in the CLI unit suite and in the served route's suite. Nothing is ever deleted or hidden by the cap.

The hosted surface is untouched: no cap, no advertisement. The v0 contract, OpenAPI documents, route registry, parity table and the create-agent conformance row were regenerated from `docs/api/v0-contract.json`, which records the cap as a local-only difference (`expectCloud` 201). Decision recorded as ADR-0009.
