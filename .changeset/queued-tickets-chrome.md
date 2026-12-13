---
"@vibeflow-tools/ui": minor
---

The agent chat says how many tickets are queued for that agent.

When you open an agent's chat, the panel's header now states `Queued N tickets`
when the board has work waiting for it — the tickets assigned to that agent that
are still `todo`, counted from the same task list the board renders (no new
endpoint, no stored field). An agent with nothing queued shows nothing: there is
no "Queued 0 tickets", because the absence of the line is the honest state.

`in-progress` is deliberately not counted. A ticket already being worked on is
not queued — the board's own lane says so — and `review`, `done` and `backlog`
are behind the agent or parked, not waiting. The line is a status, not a button:
the board has no per-agent ticket view to open yet, and a click that leads
nowhere would be worse than no chrome at all.
