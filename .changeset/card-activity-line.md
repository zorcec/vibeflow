---
"@vibeflow-tools/cli": minor
---

One-line delivery activity on the task card (mock #5a): a shared `CardActivityLine` in `@vibeflow-tools/ui` rendering `agent · what · age` on a single fixed-height ellipsised line with a dashed top border (tokens only), fed by ONE board-scoped `GET {endpoint}?limit=200` per refresh reduced client-side to a per-task map and passed down — 30 cards make exactly one request per interval, never 30 per-card `?taskId=` polls, and a hidden tab reads nothing (it re-reads when the tab becomes visible). Wording reuses `eventVerb`/`eventDetail` from the detail panel's activity log, so the card and the panel can never drift. Absent delivery ⇒ no line at all; past 5 minutes the line reads `idle, watching`, muted — never a frozen age. Wired on both hosts: the local board passes `/api/notifications`, the hosted board `/api/v0/notifications` with its scope header (which also mounts the panel's activity log on the hosted board for the first time).
