---
"@vibeflow-tools/cli": minor
---

`vibeflow tasks --aggregate <parent>` — "what came back from the children?" in one read.

"What is happening?" used to mean opening tickets one by one, and a claim of success was checked against prose. `--aggregate` prints ONE report for a parent — one line per child with its id, status, the board's verdict and the `changed[]` summary from its result block, or `NO RESULT BLOCK YET — <why>` when the child has none (never a blank line). A block whose verdict contradicts the board's badge is printed *as a disagreement* — that is the case the report exists to surface.

- **One answer, two renderings.** The report is assembled once and printed twice (text and `--json`), so the two cannot disagree about order.
- **Read-only, exclusively.** `--aggregate` refuses every write flag (`--edit`, `--set-status`, `--add`, `--commit`, `--delete`, …) *before* anything is resolved, with `E_USAGE` and "nothing was changed". A report that silently performs the write it is reporting on is worse than no report.
- **Order is the report's decision, not the store's**: what waits on a human first (`review` → `in-progress` → `todo` → `backlog` → `done`), then id.
- **Board-only, nothing stored.** The parent resolves through the same one-id rule as `--get` (exact, unique prefix, ambiguous prefix refused naming the candidates). No queue, no state file — the board stays the state.
