# ADR-0001: v0 project/changelog are CLI-local

- Status: accepted
- Date: 2026-10-25
- Governed: `packages/cli/src/server/v0.ts`
- Reviewed: 2026-12-28 (unit-suite pins removed under the behavioral-only test directive; decision unchanged — feature-list replacement of the scope-gate pins pending)
- Reviewed: 2026-12-12 (local /api/v0 gained the agent-registry paths; project/changelog stay CLI-local, ticket kotpo37lb — decision unchanged)
- Reviewed: 2026-12-09 (local /api/v0 gained notification read+write aliases, ticket 0045949e: re-read against v0.ts — project/changelog remain CLI-local, the decision is unchanged; alias mount + contract only, no hosted surface gained these paths)
- Reviewed: 2026-11-27 (parity phase 1, ticket 0045949e: the local v0 surface now answers the SAME error envelope as the hosted one (`{ error, code, details? }`) instead of `{ error, message, expectedFormat, example }`. Paths, success bodies and this ADR's decision — project/changelog stay CLI-local — are untouched)
- Reviewed: 2026-10-25
- Decided by: owner (ticket 3bb51549f9ed825bfc8612ac181125)

## Background

The CLI local server mounts `GET /api/v0/project` and
`GET /api/v0/changelog` as thin aliases over the legacy local handlers.
Nothing on any remote surface calls them — the conformance manifest marks
`get-project` as `surfaces: ["local"]`, and the web side has no such routes
by decision (private ADR-0015).

## Decision

These two v0 reads are CLI-local-only. Never add them to a hosted surface
to "complete" the spec, and never delete them as "unused" — the kanban
bundle, the overlay, and What's New fetch them against the local origin.

## What follows from it

A ticket that wants these paths anywhere else must reverse this ADR in the
same commit AND drop the `local-only` conformance skip AND update the pins
below.

## Pins

Tests that fail if this rule is broken. Every path must exist:

- Pins: `packages/cli/tests/e2e/openapi-ship.test.ts`
- Pins: `packages/cli/tests/e2e/v0-notifications-parity.test.ts`
