---
"@vibeflow-tools/cli": patch
---

The shipped role skills now teach the model we actually built.

The booking rule is the same in both: the **ticket is the persistent artifact** — work definition, plan, evidence, result — and it is what the human reads. Agent-to-agent coordination is a tool call, not a conversation: work moves by `delegate_task` (a handoff is a ticket), corrections are live `steer_agent` (downward only, and if the worker is not streaming you assign or update the ticket instead of queuing a message), and a blocked worker moves its ticket to `blocked` with the question as the reason. Both skills previously documented a messaging tool that no longer exists, and a worker loop that did not claim its own assigned ticket first.
