---
"@vibeflow-tools/ui": minor
---

The agent chat says how many tickets are queued for that agent.

When you open an agent's chat, the panel's header now states `Queued N tickets` when the board has work waiting for it — the tickets assigned to that agent that are still `todo`. An agent with nothing queued shows nothing: there is no "Queued 0 tickets", because the absence of the line is the honest state.

`in-progress` is deliberately not counted — a ticket already being worked on is not queued — and neither are `review`, `done` or `backlog`.
