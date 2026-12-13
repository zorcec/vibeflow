---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/shared": patch
---

`agents add` defaults `notify` BY ROLE, the same rule the hosted board already applied.

A new WORKER is created muted, a new ORCHESTRATOR woken — and an explicit `--notify on|off` still wins in both directions. The local writer used to apply one flat `DEFAULT_AGENT_NOTIFY = true` to every role while `POST /api/v0/agents` answered `notify ?? role === "orchestrator"`, so the same act produced two different rows on the two surfaces: a locally added worker was woken for every event, and nothing failed loudly because a muted agent is still listed, readable and delegable — `notify` gates the wake only.

The default now lives in one place, `defaultNotifyForRole(role)` in `@vibeflow-tools/shared` (a per-role map, so a new role must state its answer to compile), and the flat `DEFAULT_AGENT_NOTIFY` constant is gone — it had exactly one consumer, and that consumer was the bug. `agents add --help` no longer advertises a flat "(default on)" that contradicts what a worker gets.
