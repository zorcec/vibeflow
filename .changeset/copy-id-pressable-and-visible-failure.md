---
"@vibeflow-tools/ui": patch
"@vibeflow-tools/cli": patch
---

The copy-id pill works in the detail panel again, and a refused copy says so.

The pill shared the card-action styling, whose resting state is hidden until a task card is hovered — but the detail panel's ID tile has no task card above it, so the pill was painted and dead to every click. It now uses the same always-visible variant the other out-of-card controls use, so the look stays consistent and the button is pressable.

Second half, same defect: copying used to report success even when the clipboard refused, so the pill painted a green "copied" check over an empty clipboard. A failed copy now keeps the copy glyph in a danger tint, sets `data-copy-failed="true"`, and its name and tooltip say the copy failed and quote the id so you can copy it by hand.
