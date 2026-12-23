---
"@vibeflow-tools/ui": minor
---

Chat state: one minimal activity status line.

The chat now says what the agent is doing without adding noise: one small status line above the composer, driven only by the stream ("thinking", "reading file…", "running a command…", "writing…", "waiting for approval"). Idle renders the same reserved slot empty and still — no fake animation, no layout shift — and the transcript's tool runs and reasoning markers no longer pulse on their own, so only one moving indicator exists at a time. The dots stop animating under `prefers-reduced-motion`.
