---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
"@vibeflow-tools/ui": minor
---

Agent chat messages show sent / delivered / read ticks.

A line you send in an agent chat now carries WhatsApp-style delivery ticks on your message row: one tick = sent (the board accepted the line), two ticks = delivered (the agent's harness took it), two accent-blue ticks = read (the harness has seen it). Hovering the row reveals a small toolbar naming the status; the tick itself carries the status for screen readers.

Status is never guessed by the page. The board owns a closed vocabulary (`sent`, `delivered`, `read`) and writes it as server-generated `receipt` frames: `sent` when it stores your line, `delivered`/`read` only when the harness acks the input frame it received (`agents chat --stream` and the pi extension both ack). A harness that does not ack leaves the line at one tick. Receipts ride the per-chat ring, so reconnecting or reloading keeps the same ticks.

Viewer input frames also gain an optional stable `clientId`, echoed on the stored line, so a send can be correlated with its server confirmation.
