---
"@vibeflow-tools/cli": patch
---

Remove the task-scoped agent chat drawer from the detail panel (ticket hcnpxxpqvzvzo02br6c0670g). Chat is 1-1 with an agent, not with a task: the drawer duplicated every comment as a second render on the Activity tab and shipped a half-product ahead of the agent-scoped stream that replaces it (feature esh964fr5jlde6d8ptv0q6h7). The panel shows Details / Activity / Files again, and a comment renders once. The send→agent button (panel header and card hover) is unchanged — it still uses the same host-wired endpoints. `AgentChatDrawer` and `chat-client.ts` remain exported and unit-tested so the streaming chat can reuse them; the Playwright spec that drove the drawer through the panel is retired with it (no panel entry point remains), and the stage comment spec goes back to asserting a single render.
