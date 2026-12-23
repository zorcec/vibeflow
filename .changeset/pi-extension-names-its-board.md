---
"@vibeflow-tools/cli": patch
---

The pi extension names its board, so an account with several boards works again.

Every request from the pi extension now carries the project's board, so a multi-board account no longer gets a scope refusal and a board registers the agent on the board the project pins instead of an arbitrary membership. A project on a local board sends neither, and its traffic is unchanged.
