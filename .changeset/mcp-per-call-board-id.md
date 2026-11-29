---
"@vibeflow-tools/cli": minor
---

**Optional `boardId` per call on the task-scoped MCP tools.** `list_tasks`,
`get_task`, `update_task`, `add_comment`, `claim_next_task` and `attach_file`
now accept an optional `boardId`:

- **Present** → every request of THAT call alone is scoped to the named board
  (`X-Vibeflow-Scope: <boardId>`); the scope is per request, so nothing about
  the server contract changes.
- **Absent** → byte-for-byte today's behaviour: the project's own board, no
  other change anywhere.
- **Wrong / non-member board** → the server's own membership refusal travels
  back to the caller unchanged — never swallowed, never a client-side guess.
- **Fail-closed unchanged**: an unscoped write on a multi-board account is
  still refused with `422 SCOPE_REQUIRED`, and no unscoped write ever becomes
  legal.
- Id-prefix resolution stays board-local by construction: the listing a prefix
  resolves against is always scoped to exactly one board, so ambiguity is
  answered inside that board — there is no cross-board match to guess between.
- `verify_task` deliberately takes NO `boardId`: the verify engine reads the
  task record and writes its comment through the local store, so it issues no
  board-scoped request and a scope field there would silently do nothing.

Discover ids first with the read-only `list_boards` tool.
