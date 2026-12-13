---
"@vibeflow-tools/cli": minor
---

`vibeflow tasks --aggregate <parent>` — "what came back from the children?" in one read.

Workflow §12.1 stage 8 told an orchestrator to read each `review` child's result
block, and stage 10 to answer the human in ≤5 lines. Neither had an
implementation: "what is happening?" meant opening tickets one by one, and a
claim of success was checked against prose.

`--aggregate` prints ONE report for a parent — one line per child with its id,
status, the board's verdict and the `changed[]` summary from its result block, or
`NO RESULT BLOCK YET — <why>` when the child has none (never a blank line). The
block is read by the same shared `parseResultBlock` the submit warning uses, so
the two cannot drift, and a block whose verdict contradicts the board's badge is
printed *as a disagreement* — that is the case the report exists to surface.

- **One answer, two renderings.** The report is assembled once and printed twice
  (text and `--json`). It used to be two paths, and they disagreed: the JSON form
  emitted the store's child order while the text form sorted its own copy.
- **Read-only, exclusively.** `--aggregate` refuses every write flag
  (`--edit`, `--set-status`, `--add`, `--commit`, `--delete`, …) *before* anything
  is resolved, with `E_USAGE` and "nothing was changed". A report that silently
  performs the write it is reporting on is worse than no report — that was the
  other half of the bug.
- **Order is the report's decision, not the store's**: what waits on a human
  first (`review` → `in-progress` → `todo` → `backlog` → `done`), then id. The
  board's storage order is not a contract, and a report must not change shape
  with the backend.
- **Board-only, nothing stored.** The parent resolves through the same one-id
  rule as `--get` (exact, unique prefix, ambiguous prefix refused naming the
  candidates); children come from the store's relation slice, so a hosted board
  is never enumerated. No queue, no state file — §12.2 keeps the board as the
  state.
