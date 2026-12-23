---
"@vibeflow-tools/ui": minor
"@vibeflow-tools/cli": patch
---

The header's Watching badge is removed — the Team panel is the roster.

The badge ("Watching N", with a popover listing every follower) was built when the roster lived nowhere else. The board now has a **Team** button in the same header that opens the Team panel: the agents, their presence, harness, notify state, plus add / promote / remove / chat. Keeping both meant two answers to one question in one header, so the thinner one is gone: no badge, no popover, and no subscribers poll from the header.

What that changes for a board with **no chosen front door**: the header shows no agent chip at all instead of falling back to the Watching list. The roster is one click away in the Team panel on every board, and the header never invents an agent to fill the slot.

Two smaller consequences:

- A chat target is a **board agent**, so a raw feed follower with no registry row (`notifications --follow`, or a pi session attaching under a per-process alias) is no longer clickable anywhere in the UI. `vibeflow agents add --name <name>` (or attaching under `VIBEFLOW_ACTOR=<name>`) is what makes such a session a chat target.
- The free-text `vibeflow agents status` line was only ever painted by that popover. The write still works; nothing on the board renders it.
