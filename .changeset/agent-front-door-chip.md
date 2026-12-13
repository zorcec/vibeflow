---
"@vibeflow-tools/ui": minor
---

The board header can show the board's front door.

A board can now name the agent that owns its front door, and the header renders one chip for it — the agent's name and a presence dot, clickable to open that agent's chat. A board that has not chosen one renders the header it always had: no chip, and no agent invented to fill the gap. (When this landed the fallback was the header's Watching badge; that badge has since been removed — see *the header's Watching badge is removed* — so the empty state today is simply an empty chip slot, with the roster in the Team panel.)

Presence is deliberately three-state. "Online" is a socket, "offline" is a socket we know is gone, and an unread presence is shown as *presence unknown* rather than offline — a header that treated a slow first paint as "offline" would flip a live agent to dead on load. The chip also never infers a role: a front door seeded from config has no agent row and therefore no role, and it says so by staying quiet.
