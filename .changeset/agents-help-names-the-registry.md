---
"@vibeflow-tools/cli": patch
---

`vibeflow agents --help` describes the registry, not the old Watching roster.

The line was written before agents became board rows and still opened with "Agent-facing helpers for the board's Watching roster". It now names what the command is: the board's agent registry — add, remove, promote, list — plus the helpers an agent's own session runs: `chat`, `run`, `status`.
