---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The duplicate floating intercom launcher is removed from the board.

- `AgentIntercom` (the fixed bottom-right "Orca" pill) is deleted from the shared UI package and from both boards (the CLI kanban and the hosted kanban app). The header chat badge (`AgentFrontDoorChip`) is now the single front-door chat entry.
