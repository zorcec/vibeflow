---
"@vibeflow-tools/cli": minor
---

Add the transport layer for a pi coding-agent extension so an agent running in
pi can be streamed from the board without starting a separate chat process.
This slice is the agent-socket lifecycle only: `hello` first, a 30 s heartbeat,
capped-backoff reconnects that never throw into the agent session, an idempotent
teardown that clears every timer, and a `send` that drops frames instead of
failing when the connection is down. Nothing is wired to it yet — the event
mapping, the input path and the packaging land in the following slices, so no
behaviour changes for anyone using the CLI today.
