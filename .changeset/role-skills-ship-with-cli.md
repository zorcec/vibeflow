---
"@vibeflow-tools/cli": minor
---

Agents now ship with their role instructions.

Two skills — `vibeflow-orchestrator` and `vibeflow-worker` — travel inside the package so installing `@vibeflow-tools/cli` delivers the pi extension and the role instructions as one unit. `vibeflow setup pi` also copies them into the agent's skill directory, and `--check` names a missing skill instead of printing a version mismatch that is not one.
