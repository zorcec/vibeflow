---
"@vibeflow-tools/cli": patch
---

Remove the per-card agent status line from kanban task cards (ticket ltoqwkodkgchdpzsnkv9vs2l). The card-level delivery line (`agent · verb · age`, ageing to `idle, watching`, fed by one board-scoped `?limit=200` activity read) is gone on the owner's instruction, alongside the task-scoped chat drawer removed minutes earlier — the released board shows no agent status on a card, and makes no board-wide activity request at all. What stays: the detail panel's `ACTIVITY LOG` (Details tab, its own `?taskId=&limit=20` read), the Watching badge/popover, and the send→agent button. `CardActivityLine`/`cardActivityReduce`/`useBoardCardActivity` and their story are deleted with the feature; the agent-scoped 1-1 stream (feature `esh964fr5jlde6d8ptv0q6h7`) is the later replacement.
