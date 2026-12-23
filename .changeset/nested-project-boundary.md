---
"@vibeflow-tools/cli": patch
---

A project that carries its own `.vibeflow` store is its own board.

The enclosing-project lookup for a board link now stops at that boundary, so a local demo board nested inside a linked repository stays local instead of reading the enclosing project's board.
