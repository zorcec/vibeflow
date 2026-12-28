---
"@vibeflow-tools/cli": patch
---

`vibeflow agents delegate` (and MCP `delegate_task`) now resolves and writes tasks on a hosted board, so delegating an online-only task no longer fails with `No task <id> on this board.`; the assignee and `## Brief` land on the board (replacing any existing brief in place), while local-board behavior is unchanged.
