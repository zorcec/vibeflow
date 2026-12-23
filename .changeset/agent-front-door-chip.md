---
"@vibeflow-tools/ui": minor
---

The board header can show the board's front door.

If your board names a front-door agent, the header shows one chip for it — the agent's name and a presence dot — and clicking it opens that agent's chat. A board that has not chosen one shows the header it always had: no chip, and no agent invented to fill the gap.

Presence has three states: online, offline, and unknown while the first roster read is still in flight, so a slow load never flashes a live agent as offline. A front door named only in config has no role, and the chip stays quiet about it.
