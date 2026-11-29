---
"@vibeflow-tools/cli": patch
---

The chat drawer no longer turns a `wait.released: "ready"` answer into an immediate re-ask — the feed's long-poll loop now falls back to the 10 s poll for `ready` (only a real hold, `released` ≠ `ready`, keeps the immediate re-ask), the same rule the `notifications --follow` loop already applies. A filtered chat read whose `nextTs` is pinned behind a dropped event answers `ready` with the SAME cursor forever; before this fix an open detail panel drove that answer into an unbounded request storm (one request per event-loop turn). Covered by a request-storm regression test in the drawer's unit suite and by the pinned-cursor e2e leg.
