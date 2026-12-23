---
"@vibeflow-tools/cli": patch
---

`vibeflow agents list` now reads a linked board's roster instead of answering "No agents registered on this board" while the board has a team.

In a project linked to a board the output carries the `[online · …]` tag, and the JSON adds `source: "online"`, `mode`, `board` and `localFile: false`. Local boards are unchanged.
