---
"@vibeflow-tools/ui": minor
"@vibeflow-tools/cli": patch
---

The header's Watching badge is removed — the Team panel is the roster.

The badge ("Watching N", with a popover listing every follower) was built when the
roster lived nowhere else. The board now has a **Team** button in the same header
that opens the shared Team panel: the agents, their presence, harness, notify
state, plus add / promote / remove / chat. Keeping both meant two answers to one
question in one header, so the thinner one is gone: no badge, no popover, and no
subscribers poll from the header.

What that changes for a board with **no chosen front door**: the header now shows
no agent chip at all instead of falling back to the Watching list. The roster is
one click away in the Team panel on every board, and the header never invents an
agent to fill the slot (ADR-0008 item 5 — the front door is a decision, not an
inference).

Two smaller consequences, stated rather than discovered:

- A chat target is a **board agent**, so a raw feed follower with no registry row
  (`notifications --follow`, or a pi session attaching under a per-process alias)
  is no longer clickable anywhere in the UI. `vibeflow agents add --name <name>`
  (or `VIBEFLOW_ACTOR=<name>`) is what makes such a session a chat target, which
  is the same row `agents chat` registers before it attaches.
- The free-text `vibeflow agents status` line was only ever painted by that
  popover. The write still publishes on the subscribers route; nothing on the
  board renders it today.

The `Header` no longer takes a `watching` prop. A host that passed one drops it —
the prop is gone, not ignored.
