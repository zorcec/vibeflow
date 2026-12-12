---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/api-core": minor
---

`steer_agent` — a correction into a worker's RUNNING turn, and the rule that keeps it honest.

The fifth verb of the agent protocol (ADR-0008 item 7). It is live only and it stores nothing: there is no message store and no queue, so a target with no live socket is answered with the two BOARD ACTS that replace a message — `delegate_task` to assign the work, or a ticket/brief edit — and that answer is a success, not an error. Every refusal has a name: `STEER_NOT_DOWNWARD` (resolved from the caller's OWN registry row via `$VIBEFLOW_ACTOR`, so worker → orchestrator and worker → peer are both refused rather than dropped), `STEER_INPUT_DISABLED` (the same `stream.input` permission the human chat path needs, off by default — a steer must not be the hole that bypasses it), `STEER_ALREADY_THIS_TURN` (one per turn; the boundary is the harness's own settle frame, so a second correction waits instead of piling up), and `STEER_TASK_NOT_STATED` (a scope-changing steer must name a ticket the worker already owns, and the CALLER edits it in the same act — the tool never writes the ticket).

The relay is `POST /api/stream/agents/:agentId/steer` on the local board, which hands the line to the agent on the SAME frame the human input path uses, so a harness needs no second code path to be steerable; the transcript shows it as a `system` frame naming the caller, never as a line the human typed.

Also fixed on the way: `.vibeflow/config.json`'s `stream` field is now typed as the two shapes it actually has (`boolean` or `{ extension, input }`), and `agents chat --stream/--no-stream` no longer collapses the object shape to a boolean — which would have silently wiped the project's `input` permission.
