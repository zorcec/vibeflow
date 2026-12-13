---
"@vibeflow-tools/ui": minor
"@vibeflow-tools/cli": minor
---

The Team panel lists live sessions that have no registry row.

A pi session attached under an alias (`pi-1479`) registers nothing by design — an alias names this process, a name names an agent — so the roster never had a row for it, and since the header's Watching badge was deleted there was nowhere a human could see it or open its chat. The shared Team panel now grows a **Live sessions** section for exactly those sockets: the name, the harness/pid when the board reports them, an explicit *unregistered session* label, and the same chat entry a row offers.

Two lists, one entry per name: an agent that HAS a row is still shown once, as a row, and the section disappears when every live socket has a row. Nothing is written — presence stays computed at read time and no agent file is touched — and a closed panel reads no roster at all. `useLiveSessions` is the shared reader; each board passes its own endpoint, so the hosted board can show the same section without a second copy of the component.
