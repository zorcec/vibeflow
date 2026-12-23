---
"@vibeflow-tools/ui": minor
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

The local board gets the Team panel — and a local team of one orchestrator + one worker.

The panel already existed on a linked board; a local board only had the roster popover. The local board now renders the same shared Team panel from a new header **Team** button: agents, presence, harness, notify, model, notification filter, chat, promote and remove — the same acts in the same panel.

**The local cap: `LOCAL_TEAM_FULL`.** A local board runs one orchestrator + one worker. A third agent is refused by the board itself with `LOCAL_TEAM_FULL` (409); the message names the cap and the way out — remove a row, or run a bigger team on a linked board.

**Existing teams are grandfathered.** The cap refuses a NEW addition only: a registry that already holds three agents keeps all three, lists all three and refuses a fourth. Nothing is ever deleted or hidden by the cap.
