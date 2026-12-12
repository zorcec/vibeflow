---
"@vibeflow-tools/cli": minor
---

Agents now ship with their role instructions.

Two skills — `vibeflow-orchestrator` and `vibeflow-worker` — travel inside the package (`src/skills/` → `dist/skills/`, declared in the `pi` manifest) so `pi install @vibeflow-tools/cli` delivers the extension and the role instructions as one unit. `vibeflow setup pi` also copies them into the agent's skill directory, and `--check` names a missing skill instead of printing a version mismatch that is not one.
