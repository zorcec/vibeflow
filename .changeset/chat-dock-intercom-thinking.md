---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The board chat now has a thinking pulse, docks on the right, and scrolls a long transcript.

- While the model reasons, the chat shows an animated "thinking" indicator again; it ends as soon as text or a tool call follows.
- The chat panel docks on the right edge of the board inside the board row. Its height is bounded by that row and the transcript list scrolls vertically instead of the panel growing past the viewport and being cut off. Opening a chat dismisses the floating Team roster so it cannot cover the dock.
