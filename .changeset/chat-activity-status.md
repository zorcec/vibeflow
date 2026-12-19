---
"@vibeflow-tools/ui": minor
---

Chat state: one minimal activity status line.

The chat now says what the agent is doing without adding noise: one 11px
status slot above the composer, derived from server-pushed stream state only
("thinking", "reading file…", "running a command…", "writing…",
"waiting for approval"). Idle renders the same reserved slot empty and still —
no fake animation, no layout shift — and the transcript's tool runs and
reasoning markers no longer pulse on their own, so exactly one moving
indicator can exist at a time. The dots stop animating under
`prefers-reduced-motion`. Local board and hosted app share ChatPanel, so both
surfaces get it.
