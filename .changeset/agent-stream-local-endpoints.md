---
"@vibeflow-tools/cli": minor
---

The local board now serves the agent streaming-chat endpoints: `/api/stream/agent` for a harness, `/api/stream/chats/:chatId` for a viewer, and `POST /api/stream/agents/:agentId/chats` for the click. A chat is created only when a human opens one, `seq` is assigned by the server so a reconnecting viewer resumes without a gap, and closing the last viewer ends the session. Nothing is persisted and nothing touches the notification feed.
