---
"@vibeflow-tools/cli": minor
---

`vibeflow agents run` — the attach you start once and forget.

`vibeflow agents chat` is a conversation command: an envelope, notes on stderr and a
flag for every decision. `agents run` is the one you leave in a terminal tab:

```sh
vibeflow agents run --name Ana
# Ana · local board · view-only (stream.input off) · pid 41233 · registered (worker) · Ctrl-C to stop
```

It presents `Ana` on the board (registering the row the first time), holds the same
agent socket `agents chat` opens, prints **one** line of state, and on Ctrl-C or
`SIGTERM` exits **0** with nothing left behind: the socket closes, the board lists the
agent as offline, and this project's attach lock is released, so the next start is
accepted immediately instead of refusing `STREAM_EXTENSION_ATTACHED` forever.

It is not a daemon and it spawns no harness — your shell is the supervisor. `--quiet`
prints nothing and `--json` carries the same sentence in one document. Typing into the
session is opt-in per project (`stream.input`, default off) and the line says so; the
project's `stream: false` opt-out is still refused by name. One agent per project: a
second `agents run` refuses naming the one already attached, and `--force` attaches
anyway without taking the first agent's claim.
