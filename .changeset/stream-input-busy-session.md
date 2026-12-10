---
"@vibeflow-tools/cli": patch
---

Messages typed into a streaming agent panel are delivered while the agent is busy instead of failing.

pi only exposes "is the agent idle" on the per-handler context, so the extension's pre-check read `undefined` and every line typed mid-turn was sent as if the session were free — pi refused it, and the refusal surfaced in the session as an extension error. Input is now queued as a follow-up when the agent is processing (and retried the same way if a turn starts in between), so typing during a long tool run lands after the current work instead of erroring.
