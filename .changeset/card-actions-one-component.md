---
"@vibeflow-tools/ui": patch
---

Every action in a task card's cluster is now the same control.

The copy-id pill, the advance-to-next-lane chevron and the send-to-agent trigger each carried their own box, colour, hover well and focus ring, so three controls with the same intent read as three different widgets — and each new action was another chance to drift. They render one shared `TaskActionButton` and share `.kb-task-action` in the stylesheet: 22 px in-flow box, faint glyph, the same lit hover well, one focus ring, the same opacity-only reveal on card hover (never a layout shift, always tab-reachable), the same visible-and-tappable branch on touch, and the same mid-drag suppression. The detail panel's header twin keeps the look with `--always` and no reveal.
