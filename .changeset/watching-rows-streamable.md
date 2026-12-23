---
"@vibeflow-tools/ui": patch
---

`/api/notifications/subscribers` (and its `/api/v0` twin) now reports which rows are actually streaming.

Each row carries a socket-backed `streaming` flag, so a reader can tell a follower apart from a clickable chat instead of letting a click end in "no such streaming agent". A board that does not report streaming keeps the previous shape.
