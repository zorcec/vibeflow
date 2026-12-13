---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

`vibeflow agents run` / `agents chat`: **an authenticated attach registers the agent.**

There is no longer a manual step. Attaching as a name the board does not know creates the
row on that board and then attaches, so the agent appears in the Team panel, the header
chip, `list_agents` and `delegate_task` targets with nothing done by hand:

```sh
vibeflow agents run --name Ana
# registered Ana (worker) — the board lists it now · local board · view-only (stream.input off) · pid 41233 · Ctrl-C to stop
vibeflow agents run --name Ana
# attached as Ana · local board · view-only (stream.input off) · pid 41234 · Ctrl-C to stop
```

Both surfaces answer from ONE rule (`attachRegistration` in `@vibeflow-tools/shared`), so
the local board (`.vibeflow/agents.json`) and a hosted board (`POST /api/v0/agents` with the
PAT the attach already carries) cannot disagree about what an attach creates:

- an auto-created row is a **worker**, never an orchestrator — the front door stays a human
  decision (`vibeflow agents promote`, or an explicit `--role orchestrator`);
- it follows the **by-role wake default**, so a new worker is muted and wakes nobody;
- an agent the board already knows is **presented, not rewritten**: `role` and `notify` are
  untouched, and only a differing harness/version is refreshed so drift is visible;
- a **refused** registration fails the attach with the board's own code and hint instead of
  attaching to a row that does not exist — and a name already live on another machine is
  still refused (`AGENT_ALREADY_LIVE`), so this is not a way around one-name-one-agent;
- read-only commands (`agents list`, `tasks`, `notifications`) register nothing.

The pi extension keeps registering nothing on purpose: it attaches as `pi-<pid>`, a
per-process alias that dies with the session, not a name a human chose. A named attach
(`--name`, or `agents chat` under `VIBEFLOW_ACTOR=ada`) is what registers.
