---
"@vibeflow-tools/cli": minor
---

The board's notification filter, applied under the file that overrides it.

The filter used to live only on the machine: `.vibeflow/notifications-filter.json` and
the `--filter-*` flags. A follower on a linked board now also reads what the **board**
says for it — `agents.settings.notify.filter`, served per agent as `notificationFilter`
by `GET /api/v0/agents` on both surfaces (local `.vibeflow/agents.json` and hosted) — and
resolves ONE effective filter from all of them, in this order:

```
--filter-* flag  >  machine file  >  user file  >  board  >  shipped default
```

The machine file **wins over the board** on purpose: "no account, no server" is what the
file is for, and a board that beat it would make the file advisory.

What is new and checkable:

- **`notificationFilter` on the wire, both surfaces.** Derived from `settings.notify.filter`
  on every read, never stored twice, and `null` when the row stores none.
- **`null` means the board said NOTHING.** It never overrides a file, and it is never read
  as "no filter at all" — the shipped default still applies underneath. That distinction is
  the whole point: a board that substituted the default would be indistinguishable from a
  board that stated it, and the file could not be known to be the override.
- **The order lives in one pure function** (`resolveNotificationFilter`) with a unit test per
  rung, so the command that REPORTS the filter and the follower that SENDS it cannot disagree.
- **`vibeflow notifications filter --show` names the layer that won**, and prints the board's
  value even when a file beat it:

```sh
vibeflow notifications filter --show
# board (online) for "Ada": type=task.comment, status=in-progress
# type = task.comment  (board)
# status = review  (project)
```

The filter's MEANING is unchanged — same dimensions, same wire parameters, same server-side
predicate. Only where the constraint comes from is new. `--no-filter` / `--filter-reset`
bypass every layer including the board; an anonymous read (no `$VIBEFLOW_ACTOR`) asks no
board at all.
