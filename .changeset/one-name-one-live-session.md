---
"@vibeflow-tools/cli": patch
---

A second machine can no longer take over a live agent by reconnecting.

A second registration under a name that was already live silently *replaced* the first: the first machine kept thinking it was attached while every click and steer went to the second, and the loser was never told.

The second registration is now **refused** with `AGENT_ALREADY_LIVE` (409). The refusal names the agent that is live and where it streams from (the harness and pid the holder reported), and the **first socket keeps the row**. The name is freed by a closed socket or an expired heartbeat, never by a rival. `agents run` now exits cleanly with the board's own refusal (code, message and hint) instead of reporting `STREAM_ATTACH_FAILED` and asking whether the board is running — it had just answered.

Re-registering after a restart also refreshes the row's `pid`, so the refusal names the process that can actually be stopped.
