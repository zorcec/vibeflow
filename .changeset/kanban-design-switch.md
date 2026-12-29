---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/ui": minor
---

The local classic board now shows a dismissible banner linking to the new `/v2/kanban` design while preserving the board query, open task/tab and other URL context, and `/v2/kanban` gains a "Back to classic" header link that preserves the same context. Switching in either direction emits a privacy-safe `kanban_design_switch` telemetry event through the existing CLI telemetry opt-out.
