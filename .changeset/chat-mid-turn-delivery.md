---
"@vibeflow-tools/cli": patch
---

Chat messages typed while an agent is working are no longer dropped; refusals are visible.

The `agents chat` stream adapter now sends every prompt with `streamingBehavior: "steer"` (the same always-steer rule the pi extension uses — pi ignores it when idle and injects it into the live turn when busy) and waits for pi's correlated `{type:"response", command:"prompt"}` answer before acking `delivered`. A refused prompt (or a line arriving before the chat session exists) is shown to the viewer as a `system` frame naming the failure and never advances the delivery receipt. Input lines queued with no live transport are refused visibly instead of being discarded silently on the next agent reconnect.
