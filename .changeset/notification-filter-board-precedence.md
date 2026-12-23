---
"@vibeflow-tools/cli": minor
---

The board's notification filter, applied under the file that overrides it.

The filter used to live only on the machine: `.vibeflow/notifications-filter.json` and the `--filter-*` flags. A follower on a linked board now also reads what the **board** says for it — the filter stored on the agent's row — and resolves one effective filter from all of them, in this order:

```
--filter-* flag  >  machine file  >  user file  >  board  >  shipped default
```

The machine file **wins over the board** on purpose: "no account, no server" is what the file is for, and a board that beat it would make the file advisory.

- **A board that says nothing overrides nothing.** An unset board filter never replaces a file and is never read as "no filter at all" — the shipped default still applies underneath.
- **The order lives in one place**, so the command that REPORTS the filter and the follower that SENDS it cannot disagree.
- **`vibeflow notifications filter --show` names the layer that won**, and prints the board's value even when a file beat it:

```sh
vibeflow notifications filter --show
# board (online) for "Ada": type=task.comment, status=in-progress
# type = task.comment  (board)
# status = review  (project)
```

The filter's meaning is unchanged — same dimensions, same parameters, same server-side matching. Only where the constraint comes from is new. `--no-filter` / `--filter-reset` bypass every layer including the board; an anonymous read (no `$VIBEFLOW_ACTOR`) asks no board at all.
