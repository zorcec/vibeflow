---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

V2 review fixes: the v2 task meta grid falls back to `cssSelector` (preferred over `selector`), the v2 header accepts a board icon slot, the v2 detail panel exposes a `headerAction` slot rendered before Close, the local v2 board wires the shared send-to-agent button into it, send-to-agent scopes against the viewer display label, upload rollback snapshots are captured before the optimistic apply, and duplicated v2 adapter user/sort helpers are shared. The kanban-v2.css bundle budget was refreshed for the re-measured stylesheet size.
