---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The card's Send→agent trigger now reveals on hover exactly like the other actions in the card's top-right cluster (the advance chevron and the copy pill): it rests at `opacity: 0` with its 22px box still in flow, lights up on card hover (hover-capable pointers only, `0.6` and tappable on touch), on its own keyboard focus, and is suppressed mid-drag — never `display: none`/`visibility: hidden`, so the card's rect cannot shift and the button stays in the tab order. The reveal class is passed only by the card's cluster; the detail-panel header twin of the same component carries no class and stays always visible.
