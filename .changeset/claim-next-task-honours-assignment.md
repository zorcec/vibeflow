---
"@vibeflow-tools/cli": minor
---

`claim_next_task` now honours assignment. Your own tickets come first, then the unassigned pool, and a ticket assigned to a different agent is refused with `ASSIGNED_TO_OTHER` that names the holder and counts their todo tickets — so "nothing to claim" can never be mistaken for an empty board. Take it anyway with `override: true` (MCP) or `vibeflow tasks --next --override` (CLI), only when that agent is gone and the work must move.

The claiming identity is the agent's board name, read from `VIBEFLOW_ACTOR` — not the pi session id the CLI uses for echo suppression, which is not a name anyone delegates to. Without an identity only unassigned tickets are claimable and the refusal says to set it. Names are compared case-insensitively, so `VIBEFLOW_ACTOR=bo` claims the ticket delegated to `Bo`.
