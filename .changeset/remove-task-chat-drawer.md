---
"@vibeflow-tools/cli": patch
---

The task-scoped agent chat drawer is gone from the detail panel. Chat belongs to an agent, not to a task: the drawer rendered every comment a second time on the Activity tab, and it shipped ahead of the agent-scoped chat that will replace it. The panel shows Details / Activity / Files again, and a comment renders once. The send→agent button (panel header and card hover) is unchanged — it still uses the same host-wired endpoints. The drawer component stays in the library for the planned agent-scoped chat; nothing mounts it in a task panel.
