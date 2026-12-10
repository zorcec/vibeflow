---
"@vibeflow-tools/cli": patch
---

A message typed into a streaming agent panel joins the turn in progress.

pi forwards the delivery mode as `streamingBehavior` and discards it whenever the session is not streaming, so the extension now asks for `steer` on every line: safe when the agent is idle, and injected into the current turn when it is working. The earlier mode queued the line behind the turn, which made the panel look like it had ignored the human, and the idleness guess it relied on could be wrong at exactly the wrong moment — that guess is gone with it.
