---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/api-core": minor
---

`steer_agent` — a correction into a worker's RUNNING turn, and the rule that keeps it honest.

The tool is live only and stores nothing: there is no message store and no queue, so a target with no live socket is answered with the two board acts that replace a message — `delegate_task` to assign the work, or a ticket/brief edit — and that answer is a success, not an error. Every refusal has a name:

- `STEER_NOT_DOWNWARD` — resolved from the caller's own registry row via `$VIBEFLOW_ACTOR`, so worker → orchestrator and worker → peer are refused rather than dropped;
- `STEER_INPUT_DISABLED` — the same `stream.input` permission the human chat path needs, off by default;
- `STEER_ALREADY_THIS_TURN` — one per turn; a second correction waits instead of piling up;
- `STEER_TASK_NOT_STATED` — a scope-changing steer must name a ticket the worker already owns, and the caller edits it in the same act — the tool never writes the ticket.

The steer reaches the agent on the same path human chat input uses, so a harness needs no second code path to be steerable; the transcript shows it as a system frame naming the caller, never as a line the human typed.

Also fixed on the way: `.vibeflow/config.json`'s `stream` field is now typed as the two shapes it actually has (`boolean` or `{ extension, input }`), and `agents chat --stream/--no-stream` no longer collapses the object shape to a boolean — which would have silently wiped the project's `input` permission.
