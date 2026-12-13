---
"@vibeflow-tools/cli": patch
---

`agents add` explains the refusal it actually made.

Every registry refusal was followed by the duplicate-name hint — "Names are identifiers: an existing name means a different agent, not a second one" — so the correct and useful `ORCHESTRATOR_EXISTS` refusal ("this board already has an orchestrator") ended with an explanation of identifiers: a wrong answer to a question the user had not asked, in the exact seconds they are learning the model.

The hint is now chosen by the refusal CODE: `AGENT_NAME_TAKEN` keeps the identifiers line, `ORCHESTRATOR_EXISTS` names the way forward instead (`vibeflow agents promote <name>` demotes the current orchestrator and promotes its successor in the same write), and a code with no specific hint gets one line rather than somebody else's — the `--json` envelope's `error.suggestion` carries the same per-code text.
