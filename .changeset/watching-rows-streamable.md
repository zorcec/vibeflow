---
"@vibeflow-tools/ui": patch
---

The subscribers route reports which rows are actually streaming.

`/api/notifications/subscribers` (and its `/api/v0` twin) stamps a socket-backed `streaming` flag on every row, so a reader can tell a follower apart from a clickable chat instead of letting a click end in "no such streaming agent". A board that does not report streaming keeps the previous shape.

The board used to render this in the header's Watching popover; that popover is gone (see *the header's Watching badge is removed*), so the flag is a route fact for a client that reads it — the UI no longer paints it.
