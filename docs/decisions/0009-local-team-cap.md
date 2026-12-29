# ADR-0009: The local team is one orchestrator + one worker

- Status: accepted
- Date: 2026-12-13
- Governed: `packages/cli/src/core/agents/registry.ts`
- Reviewed: 2026-12-29 (Playwright pin removed under feature-list-driven test cleanup — non-catalog test removed; decision unchanged; no behavioral test remains for `LOCAL_TEAM_FULL`, the pin points to the governing source)
- Reviewed: 2026-12-28 (unit-suite pin removed under the behavioral-only test directive; decision unchanged)
- Reviewed: 2026-12-19 (the Team panel renders compact single-line rows instead of cards; the local cap decision is unchanged — still one orchestrator + one worker in the registry writer and never in the panel; ticket zbkc70peszl0dmts6ur0htwo)
- Reviewed: 2026-12-18 (the per-agent model rides the existing row's `settings` blob — `addAgent` gained an optional model, the cap is untouched: still one orchestrator + one worker, `LOCAL_TEAM_FULL` unchanged. Decision unchanged, ticket kgtbuivd15bds6rz4o2t1xdi)
- Reviewed: 2026-12-13
- Decided by: owner (ticket qns74pma)

## Background

A local board is one machine and one checkout: the team it can actually run is a
front door and a worker. Nothing stopped a local registry from growing without
limit, while the online board is where a larger team belongs — and the local
board had no place to say so. The limit must be a board rule, not a UI rule,
because a CLI `agents add`, a second tab and the board's own POST are the same
write.

## Decision

A LOCAL board holds at most one orchestrator + one worker (`LOCAL_TEAM_MAX_AGENTS
= 2`). The refusal is enforced in `addAgent` — the single local writer the local
`POST /api/v0/agents` goes through — with the named code `LOCAL_TEAM_FULL`, and
its message names both the cap and the way out (the online board at
`https://app.vibeflow.tools`). The HOSTED surface stays unlimited and never
answers this code.

**Grandfathering is part of the rule:** the cap refuses a NEW addition only. A
registry that already holds more than two keeps every row — it is never
migrated, deleted or hidden. A board with three agents lists three and refuses a
fourth.

The Team panel is presentational and does not enforce any of this (it states
that rule in its own header, and the private repo's decision record carries the
long form): the panel offers, the board refuses, and the refusal is shown
verbatim. The local board passes the panel a footer slot advertising the online
board; the hosted board passes none, so both render the identical component
(ADR-0008 item 6).

## What follows from it

To lift or change the cap: change `LOCAL_TEAM_MAX_AGENTS` (and its message) in
`packages/shared/src/agent-registry.ts`, keep the grandfathering branch, and
update the pins below in the same commit. Do not port the cap to the hosted
create route — an unlimited team is the online board's whole point.

## Pins

- Pins: `packages/cli/src/core/agents/registry.ts`
