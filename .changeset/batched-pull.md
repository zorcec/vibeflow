---
"@vibeflow-tools/cli": minor
---

Batched `vibeflow pull`: the export fetch now asks for a bounded window
(`?limit=100&maxBytes=512KiB`, continued with `after=<cursor>`) and stitches
the server's `nextCursor` batches into one journaled merge, so a large board
no longer has to fit one ever-growing archive response inside two independent
timeouts — pi's per-request timeout and the edge's origin-wait. Each batch is
small by the decision constants (task window + byte budget, math in the pull
transport module), a mid-pull failure rolls EVERY applied batch back from one
session journal (pre-pull bytes per path, first touch wins) so a failed pull
leaves the store byte-identical, and a re-run completes idempotently. An old
server that ignores the params still answers the full archive in one request
— detected by the missing batch headers and treated as a single batch. When
the MCP client sends a progress token, the pull tool now emits
`notifications/progress` at batch boundaries and as bytes stream in (throttled
otherwise), which resets the client's per-request timeout during long
downloads; a reset mid-body is returned as a retryable failure, never thrown.
