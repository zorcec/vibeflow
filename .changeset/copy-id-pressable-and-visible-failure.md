---
"@vibeflow-tools/ui": patch
"@vibeflow-tools/cli": patch
---

The copy-id pill works in the detail panel again, and a refused copy says so.

The "one component for every card action" refactor gave the pill the shared `.kb-task-action` look, whose resting state is `opacity: 0; pointer-events: none` lifted only by `.task-card:hover .kb-task-action`. The detail panel's ID tile renders the same control — and there is no `.task-card` above it, so the reveal could never fire: the pill was painted (its inline `opacity: 1` survived) but stayed `pointer-events: none`, i.e. visibly there and dead to every click. It now opts into the shared `.kb-task-action--always` escape hatch (the same one `TaskActionButton` and `SendToAgentButton` already use for controls outside a card), so the look stays singly sourced and the button is pressable.

Second half, same defect: `copyTextToClipboard` resolved `void` on every path, so a denied permission or a refused `execCommand` was indistinguishable from success and the pill painted the green "copied" check over an empty clipboard. It now returns whether the text actually reached the clipboard; on failure the button keeps the copy glyph, repaints it in the danger tint, sets `data-copy-failed="true"`, and its name/title say the copy failed and quote the id so it can be copied by hand.
