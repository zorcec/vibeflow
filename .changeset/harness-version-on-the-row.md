---
"@vibeflow-tools/cli": minor
---

Harness version on the agent row, so drift is visible.

A row already said `harness: "pi"` — which harness, never which version, so an agent
on an old harness failed in ways nobody could see from the board. `agents run` now
records the harness version on the row at registration and **refreshes** it on every
later attach (the attach is the `hello`), and `agents list` prints it:

```sh
vibeflow agents list
#   ○ Ada  · pi 1.5.0  · notifications off
#   ○ Bo   · pi unknown  · notifications off
```

`GET /api/v0/agents` carries the same `harnessVersion` per row.

Three rules, each pinned by a test:

- **It is a row fact, never presence.** `live` is still computed at read time and
  stored nowhere (ADR-0008); the version rides beside `name`/`role` and a stale
  version never means "this agent is gone".
- **Unknown is an answer.** No `pi` on `PATH`, a probe that times out, a `--version`
  that prints nothing recognisable: the row stores `null` and every surface renders
  `unknown`. Never a fabricated number, never "up to date".
- **Drift is a warning, not a lock.** When the row's version differs from the harness
  on this machine, `agents list` appends `· drift: this machine runs pi 1.5.1`. A row
  is still listed, still usable, still attachable. A probe that cannot run leaves the
  comparison `unknown` — it never erases a version a previous attach measured.
