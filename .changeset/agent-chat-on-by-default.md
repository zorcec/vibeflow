---
"@vibeflow-tools/cli": minor
---

Agent chat is now on by default: `vibeflow agents chat` attaches without a flag, and `--no-stream` opts this project out (remembered in `.vibeflow/config.json`), with `--stream` to re-enable. Nothing starts on its own — the command still has to be run, and a chat still only begins when a human clicks the agent.
