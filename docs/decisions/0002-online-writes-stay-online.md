# ADR-0002: online writes stay online

- Status: accepted
- Date: 2026-10-25
- Governed: `packages/cli/src/core/remote-task-store.ts`
- Governed: `packages/cli/src/saas/pull-archive.ts`
- Reviewed: 2026-12-28 (agent delegation now writes the ticket's `agent` and `## Brief` through the remote PATCH adapter — still one PATCH per call, awaited, no local file minted, no local-store fallback; decision unchanged, ticket r8j28p5gn9wm5mio4yvjv1ks)
- Reviewed: 2026-12-19 (ticket la1kmhzlfbo368aor1497vnb: online mode signal adds output/JSON fields only — still no local write on an online mutation; also covers 5a5f270e's online repair-notice projection fix in `remote-task-store.ts` — decision unchanged)
- Reviewed: 2026-11-29 (batched pull, ticket znk1bgzuuidb4156mrc3gzi0: `pull-archive.ts` gains a journal SESSION spanning multiple export batches — pre-pull bytes per path at first touch, any batch failure rolls the whole pull back, the dir still drops only when the merge is complete — still one materialisation path on push/pull, still no local write on an online mutation; decision unchanged)
- Reviewed: 2026-11-27 (drift from a35b1f3f: `pull-archive.ts` now runs its write phase under an undo journal so a killed pull cannot leave a half-applied merge — still one materialisation path on push/pull, still no local write on an online mutation; decision unchanged)
- Reviewed: 2026-11-23 (test-only: an e2e now pins the online read contract against a local HTTP double — decision unchanged)
- Reviewed: 2026-11-08 (b02d154 routes comment text through one `projectCommentText` helper inside the same adapter and its SaaS client — still one remote write path per call and no local-store fallback; decision unchanged)
- Decided by: owner (ticket 3bb51549f9ed825bfc8612ac181125)

## Background

Reads and writes against the remote board go through the remote store
adapter (`remote-task-store.ts`): one POST/PATCH per call, awaited before
success is reported. A stale local copy must never look current, so the
adapter refuses instead of falling back to local files.

## Decision

Online writes never touch the local store — no local file on success or
on refusal. Only `push`/`pull` materialise the local store from the
remote (`pull-archive.ts`). Unrouted mutations (delete, attach,
maintenance) throw `RemoteWriteNotRoutedError` loudly instead of landing
on the wrong backend.

## What follows from it

A new write path must route through the same ports or throw — never a
quiet local fallback. The e2e suite runs local dirs holding stale
sentinels the remote never names: if any path consults local files, the
sentinel shows up and the test goes red.

## Pins

Tests that fail if this rule is broken. Every path must exist:

- Pins: `packages/cli/tests/e2e/tasks-online-write-effects.test.ts`
