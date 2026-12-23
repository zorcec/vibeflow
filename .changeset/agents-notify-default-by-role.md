---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/shared": patch
---

`agents add` now picks the `notify` default by role.

A new worker is created muted and a new orchestrator is woken; an explicit `--notify on|off` still wins in both directions. Previously the command muted nothing locally, so a locally added worker was woken for every event while the same agent created on the board was muted. `vibeflow agents add --help` no longer advertises a flat "(default on)" that contradicts what a worker gets.
