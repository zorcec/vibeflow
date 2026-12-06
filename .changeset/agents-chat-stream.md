---
"@vibeflow-tools/cli": minor
---

`vibeflow agents chat --stream` attaches your terminal to the board as a streaming agent. Nothing runs until a human clicks the agent in the Watching popover: each click starts a fresh pi session, the board sees its output as it happens, what a board member types reaches that session, and closing the chat ends it. `--input off` declares a view-only agent that refuses typed input.
