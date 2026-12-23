---
"@vibeflow-tools/cli": patch
---

A message typed into a streaming agent panel joins the turn in progress.

The input used to be queued behind the current turn, which made the panel look like it had ignored you, and the idle guess it relied on could be wrong at exactly the wrong moment. A line typed while the agent is working is now steered into the running turn instead; when the agent is idle it starts the next turn as usual.
