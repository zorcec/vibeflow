---
"@vibeflow-tools/cli": patch
---

Messages typed into a streaming agent panel are delivered while the agent is busy instead of failing.

The extension's "is the agent idle" pre-check read a value pi only exposes per handler, so it always saw "free" and every line typed mid-turn was sent as if the session were idle — pi refused it, and the refusal surfaced in the session as an extension error. Input is now sent as a follow-up when the agent is processing (and retried the same way if a turn starts in between), so typing during a long tool run lands after the current work instead of erroring.
