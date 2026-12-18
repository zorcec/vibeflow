---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The board chat now has a thinking pulse, docks on the right, scrolls a long transcript, and the front door is always one click away.

- While the model reasons, the chat shows an animated "thinking" indicator again: the pi transport maps pi's `thinking_start` event to a `status "thinking"` frame, which the shared parts model turns into a reasoning phase that ends as soon as text or a tool call follows.
- The chat panel docks on the right edge of the board inside the board row. Its height is bounded by that row and the transcript list scrolls vertically instead of the panel growing past the viewport and being cut off. Opening a chat dismisses the floating Team roster so it cannot cover the dock.
- `AgentIntercom`, a fixed bottom-right launcher exported from the shared UI package, opens the board's front-door agent's chat from anywhere on the board. It hides while that agent's chat is already open and renders nothing when the board has no front door.
