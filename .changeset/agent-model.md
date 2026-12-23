---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

Per-agent model: choose which model an agent runs on.

An agent can now carry an optional model of its own. Unset means the harness default.

- `vibeflow agents model <name> <model>` sets it; `--clear` returns the agent to the harness default. `vibeflow agents add --model <model>` starts a new agent with a model already set. `vibeflow agents list` prints `· model <model>` only when one is set, and `vibeflow agents list --json` carries `model`.
- A model that is not one non-empty token (whitespace, control characters, more than 120 characters) is refused with `AGENT_MODEL_INVALID` (422), on the command line and on the board API alike. The board keeps no list of models: a model the harness does not know is the harness's refusal to report.
- `vibeflow agents chat` and `vibeflow agents run` start the harness with `--model <value>` when the agent has a model; an agent without one starts exactly as before.
