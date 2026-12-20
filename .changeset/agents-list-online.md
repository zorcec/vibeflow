---
"@vibeflow-tools/cli": patch
---

`vibeflow agents list` reads a hosted board's roster (the same helper and board scope as `list_agents`), so a linked project no longer answers "No agents registered on this board" while the board has a team; the output carries the `[online · …]` tag and the JSON adds `source: "online"`, `mode`, `board`, `localFile: false`.
