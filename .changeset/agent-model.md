---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

Per-agent model: the orchestrator can set its own and its workers' model.

A model is optional configuration of one agent's harness, stored in the row's existing `settings` blob at `settings.model` (no new column) and derived onto the shared wire as `model: string | null` by `serializeAgentRow`/`agentModelFromSettings` (alongside `notificationFilter`), so the CLI and the Team panel read one field. Absent means the harness default and is answerable as `null`, never a substituted default.

- `vibeflow agents model <name> <model>` sets it; `--clear` removes it and returns the agent to the harness default. `vibeflow agents add --model <model>` starts a new agent with one. `vibeflow agents list` prints `· model <model>` only when set, and `agents list --json` carries `model`.
- An unusable model spec is refused once in shared with `AGENT_MODEL_INVALID` (422): one token, non-empty after trimming, at most 120 characters, no control characters or inner whitespace. The board keeps no model catalogue — a model pi does not know is the harness's refusal to report.
- `agents chat`/`agents run` spawn the harness with `--model <value>` when the agent's row carries a model; absent or cleared spawns today's exact argv (`pi --mode rpc --no-session`) with no flag.
- The local `/api/v0/agents` create/patch routes accept `model` through the same shared registry writer and status map; `model: null` clears it. The hosted route and the Team panel field follow in the private repo.
