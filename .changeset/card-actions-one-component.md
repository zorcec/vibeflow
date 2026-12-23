---
"@vibeflow-tools/ui": patch
---

Every action in a task card's cluster is now the same control.

The copy-id pill, the advance-to-next-lane chevron and the send-to-agent trigger each carried their own box, colour, hover well and focus ring, so three controls with the same intent read as three different widgets. They now share one look: the same 22 px in-flow box, faint glyph, lit hover well, one focus ring, the same reveal on card hover (opacity only — never a layout shift, always reachable by Tab), the same visible-and-tappable branch on touch, and the same suppression mid-drag. The detail panel's header twin keeps the look without the reveal.
