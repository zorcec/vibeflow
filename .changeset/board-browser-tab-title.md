---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/ui": minor
---

Show the resolved project name in the browser tab on the local `/kanban` and `/v2/kanban` boards (`<Project> — Vibeflow Board`), keeping the static `Vibeflow — Board` title (with ` (dev)` in dev mode) until `/api/project` resolves a real name. Adds the shared `formatBoardTitle` helper to `@vibeflow-tools/ui/kanban` for hosted boards to reuse.
