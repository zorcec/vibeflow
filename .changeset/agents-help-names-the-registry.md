---
"@vibeflow-tools/cli": patch
---

`vibeflow agents --help` describes the registry, not the Watching roster.

The line was written before agents became board rows (ADR-0008) and still opened with "Agent-facing helpers for the board's Watching roster" — a name for a *view* that no longer captures what the command is: the board's agent registry (the rows the Team panel lists: add, remove, promote, list) **plus** the helpers an agent's own session runs (`chat`, `run`, `status`). A reader deciding whether `agents` was for them got the old, narrower answer.

The roster's wire types (`WatchingSubscriber`, `WatchingActivity`, `WatchingStatus`, `WatchingSnapshot`) also moved out of the badge component into `kanban/components/subscriber-types.ts`, beside the strict parse they describe. Nothing changes on the surface — the barrel exports the same names — but the chat client and the shared watchers store no longer import their vocabulary from a view they do not render, which is the prerequisite for ever retiring that view.
