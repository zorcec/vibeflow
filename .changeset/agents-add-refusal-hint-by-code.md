---
"@vibeflow-tools/cli": patch
---

`agents add` explains the refusal it actually made.

Every refusal used to be followed by the duplicate-name hint — "Names are identifiers: an existing name means a different agent, not a second one" — even when the real problem was that the board already has an orchestrator. The hint now matches the refusal code: a taken name keeps the identifiers line, `ORCHESTRATOR_EXISTS` points at `vibeflow agents promote <name>` (which demotes the current orchestrator and promotes its successor in the same write), and a code with no specific hint gets one plain line instead of somebody else's. `--json` carries the same per-code text in `error.suggestion`.
