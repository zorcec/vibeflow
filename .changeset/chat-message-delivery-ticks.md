---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
"@vibeflow-tools/ui": minor
---

Agent chat messages show sent / delivered / read ticks.

A line you send in an agent chat now carries WhatsApp-style delivery ticks on your message: one tick = sent (the board accepted the line), two ticks = delivered (the agent's harness took it), two accent-blue ticks = read (the harness has seen it). Hovering the message reveals the status word, and the tick carries the status for screen readers.

Status is never guessed by the page. The board writes `sent` when it stores your line and `delivered` / `read` only when the harness acknowledges it; a harness that does not acknowledge leaves the line at one tick. Receipts are part of the chat history, so reconnecting or reloading shows the same ticks.
