---
"@vibeflow-tools/cli": minor
---

`tasks --mine`, `tasks --next` / `claim_next_task` and `steer_agent` resolve the board identity
from the attach, not only from the environment.

The defect: `vibeflow agents run --name Ada` registers Ada and writes
`.vibeflow/pi-extension.lock` = `{"pid":…,"agent":"Ada",…}`, and then in the same project

```sh
vibeflow tasks --mine
# ✗ Cannot list "mine": VIBEFLOW_ACTOR is not set, so this process has no board identity.
```

The identity was on disk and the CLI refused to read it, so a worker that attached normally
could not act as itself without the human also exporting the variable — and `agents run` never
said so.

One resolver (`resolveBoardActor`), three steps, in this order:

1. `$VIBEFLOW_ACTOR` when set — the explicit choice still wins, and is still the documented way;
2. otherwise the **live attach's** own name from this project's lock — only when the lock is
   trustworthy: the same project, a pid that is ALIVE on this machine, and one name in it. A
   stale lock (crashed attach, rebooted box) is ignored, never trusted;
3. otherwise it refuses exactly as before, with the same hint.

The refusal-free paths now say **which source answered** — `identity: env` / `identity: attach`
on the `tasks --mine` summary line, an `IDENTITY_SOURCE` notice on a claim (and in `--json`
`notices`), and an `identity` field on `steer_agent`'s answer — so a wrong identity is
traceable instead of mysterious.

The `pi-<pid>` alias an unnamed attach writes is still NOT a board identity: an alias-only
session refuses, exactly as before.
