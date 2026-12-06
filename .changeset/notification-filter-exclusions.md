---
"@vibeflow-tools/cli": patch
---

Notification filters can now EXCLUDE, not just include: a value whose first character is `!` drops instead of selects, so "everything except the bookkeeping updates" is one flag — `--filter-type '!task.update'`, `--filter-actor '!board'`, or `"type": ["!task.update"]` in `.vibeflow/notifications-filter.json`. Includes still OR within a dimension, excludes are subtracted from that OR, and a dimension with only exclusions keeps everything else. A bare `!` is refused as a malformed value (HTTP 400 `INVALID_FILTER` on the feed route, a dropped dimension with a warning in the config file) instead of quietly widening — and the status spelling rule applies to the excluded token too (`!in-progress` matches `in_progress`). Nothing else about the wire changes: the marker rides the ordinary value, so `?type=!task.update` is the whole contract.
