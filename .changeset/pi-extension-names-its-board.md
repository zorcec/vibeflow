---
"@vibeflow-tools/cli": patch
---

The pi extension names its board, so a token that covers several boards works
again. The Watching-row requests now send `X-Vibeflow-Scope` — without it a
multi-board token was answered `422 SCOPE_REQUIRED` and no row ever appeared —
and the agent hello carries the project's board id, so the hosted board
registers the agent on the board the project pins instead of an arbitrary
membership. A project on a local board sends neither, and its traffic is
unchanged.
