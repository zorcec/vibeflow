---
"@vibeflow-tools/cli": minor
---

`tasks --add --decompose` creates a child that keeps the workflow's promise — or refuses by name.

A decomposed child is a child of the epic, assigned, `todo`, and carries an outcome, its constraints, its acceptance and the evidence shape expected back. That was prose only: nothing created the child or guaranteed the rest.

Now it is checkable, in the create act:

- `--decompose` asserts "this is a decomposed child" and the command **refuses, before anything is written**, with one code per missing piece: `DECOMPOSE_NO_PARENT` (no `--parent`), `DECOMPOSE_NO_ASSIGNEE` (no `--assignee`), `DECOMPOSE_UNKNOWN_ASSIGNEE` (a name this board does not have — the refusal lists the roster), `DECOMPOSE_NOT_TODO` (a status other than `todo`; claiming is the assignee's act), `DECOMPOSE_MISSING_SECTIONS` (naming which of `## Outcome` / `## Constraints` / `## Acceptance` / `## Evidence` the body lacks, heading on its own line, the same way `## Brief` is read).
- `--assignee` with `--add` is the create-time setter, the same double meaning `--type` and `--tag` already carry. An unknown name is refused (`AGENT_NOT_FOUND`) even without `--decompose`, because an assignment to nobody is invisible work. The canonical registry spelling is what gets stored, so `--assignee "  ADA "` and `ada` are one agent on the ticket too.
- On a linked board, `--add --assignee` (and therefore `--decompose`) is refused with `ASSIGNEE_ONLINE_UNSUPPORTED`: the online create has no assignee field yet, so the honest answer is a refusal rather than a child that lands unassigned while the command reports success.

The dry-run preview carries the same assignee the write stores, so a preview cannot bless a child the write refuses.
