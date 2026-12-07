---
"@vibeflow-tools/cli": minor
---

Comments can name people and agents with `@handle`. The notification event records who a comment named (never for a comment that names nobody), and `--filter-mention <handle>` — or `mention` in the follower's filter file — narrows the feed to comments that name that handle, so a watching agent can subscribe to its own mentions instead of reading every comment.
