---
"@vibeflow-tools/cli": patch
---

Notification-filter honesty and cross-backend parity (ticket l5npqfrpczft7bnzv5a4o6cl). Two defects found while re-verifying the filter work against a real local board, the real served route and a real hosted route:

1. **`status` now means the same thing on both backends.** The local vocabulary announces `in-progress` (hyphen) while the hosted ring copies the database enum verbatim (`in_progress`). The status predicate compared raw strings, so `?status=in-progress` — the only spelling the CLI documents, and the one a follower writes in its filter file — matched ZERO hosted events. The predicate now compares a normalised token (`_`→`-`, lowercased) on both cores; the status set is closed, so this can only fold the two spellings of one status, never widen to another one. `--filter-status in-progress` and `in_progress` now select the same hosted events.
2. **A one-shot filtered read is no longer silent.** `vibeflow notifications --json` now carries `filteredCount` in its envelope, and human mode prints the same `filters: … · N events in window, M delivered, K filtered` preview line `--follow` already printed. Before, `no notifications` from a filtered read was indistinguishable from an empty feed, and a machine consumer that only saw `count` could not tell the two apart. The preview is suppressed when the board refused the filter and the read fell back to unfiltered — saying `filters: …` over a page produced without them would be a lie.
