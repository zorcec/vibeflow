---
"@vibeflow-tools/cli": minor
---

`--board` on the agents commands is a project pointer, not a global selector.

ADR-0005 made auth project-scoped because a machine-global selection is a
silent-wrong-board bug. A `--board` that picks a board out of thin air is the same
failure wearing a flag, so `vibeflow agents list` and `vibeflow agents run` now
resolve their board **from the project** and the flag can only confirm that or
re-root the command:

```sh
# this project's own board — printed, so "which board" is never a guess
$ vibeflow agents list
Board: board-aaa (this project's pointer)

# a directory is a pointer to a PROJECT: the whole command moves (like git -C)
$ vibeflow agents list --board ../beta
Board: board-bbb (the project at ../beta)

# a board id naming a DIFFERENT board is refused, never adopted
$ vibeflow agents list --board board-bbb
✗ --board board-bbb names a different board than this project is linked to
  (board-aaa) — refusing instead of switching boards silently.
```

Refusals are named for the fix:

- `BOARD_POINTER_MISMATCH` — the id disagrees with this project's pointer; both ids
  are printed and the fix is running it in the right project (or `vibeflow login`).
- `NOT_CONNECTED` — this project has no pointer, so an id cannot be confirmed
  against anything. The fix is the act that creates the link, not another flag.
- `BOARD_POINTER_NOT_A_PROJECT` — a path spelling that is not a vibeflow project.

Nothing is cached: the resolution is pure reads (`.vibeflow/settings.json`, one
`statSync`), it writes no pointer and adds nothing to `~/.vibeflow`, so the project
pointer stays the only record of which board a directory belongs to. `--json`
carries `board: { id, projectDir, source }` so a script sees the same answer.
