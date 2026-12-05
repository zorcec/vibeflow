---
"@vibeflow-tools/cli": patch
---

The per-card agent status line is gone from kanban task cards. The `agent · verb · age` line (ageing to `idle, watching`, fed by one board-scoped activity read) was removed together with the task-scoped chat drawer — cards show no agent status, and the board issues no board-wide activity request at all. What stays: the detail panel's `ACTIVITY LOG` (Details tab, its own `?taskId=&limit=20` read), the Watching badge/popover, and the send→agent button. An agent-scoped 1-1 chat is planned as the replacement, not in this release.
