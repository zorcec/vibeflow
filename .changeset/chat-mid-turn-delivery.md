---
"@vibeflow-tools/cli": patch
---

Chat messages typed while an agent is working are no longer dropped, and refusals are visible.

If the agent's harness was busy, a line typed into its chat could be silently discarded. Every prompt is now delivered with "steer" semantics — ignored when the agent is idle, injected into the running turn when it is busy — and `delivered` is only shown after the harness accepts it. A refused prompt, or a line arriving before the chat session exists, appears in the transcript as a system notice naming the failure and never advances the delivery receipt. Lines queued while the agent is briefly disconnected are refused visibly instead of being dropped on reconnect.
