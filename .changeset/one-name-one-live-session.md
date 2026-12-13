---
"@vibeflow-tools/cli": patch
---

A second machine can no longer take over a live agent by reconnecting.

The socket maps on both surfaces are keyed by **agent id**, so a second registration under a name that was already live silently *replaced* the first: the first machine kept heartbeating into a connection the board had stopped reading, still believed it was attached, and every click and steer went to the second machine. The loser was never told. The plan says "two machines claim the same agent name → the second is refused with a named reason"; nothing enforced it.

The second registration is now **refused** with `AGENT_ALREADY_LIVE` (409), the refusal names the agent that is live and where it streams from (the harness and pid the holder reported), and the **first socket keeps the row**. Last-wins was the alternative and it loses on purpose: it would let any machine take an agent over by reconnecting, and this board's whole model is that a name identifies *one* agent — chat, `delegate_task` and the front-door chip all resolve it. The name is freed by a closed socket or by an expired heartbeat, never by a rival.

The decision lives once, in `liveAgentConflict` (`@vibeflow-tools/shared`), so the local board and the hosted ws service cannot answer it differently; the refusal sentence is `agentAlreadyLiveRefusal`, also shared. `agents run` now exits cleanly with the board's own refusal (code, message and hint) instead of reporting `STREAM_ATTACH_FAILED` and asking whether the board is running — it had just answered.

Re-registering after a restart also refreshes the row's `pid`, so the refusal names the process that can actually be stopped.
