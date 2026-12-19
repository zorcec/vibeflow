---
"@vibeflow-tools/ui": minor
"@vibeflow-tools/cli": minor
---

The Team panel shows and edits each agent's model.

Every agent row now carries its harness model override, or the word `default` when the agent uses the harness default, and clicking it opens a small inline editor with Set and Clear. A blank or unusable value is refused with `AGENT_MODEL_INVALID` and leaves the row's model untouched; clearing sends `null` and returns the agent to the harness default. The same value is readable from the agents API and CLI, and the agent's next chat spawn uses it.
