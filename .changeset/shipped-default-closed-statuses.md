---
"@vibeflow-tools/cli": minor
---

A follower no longer reports work on tasks that are already closed: the default subscription skips events whose task is done or cancelled, so the feed carries only things you can still act on. It is a default, not a rule — `vibeflow notifications filter --set status=…` (or `--no-filter`) overrides it, and `notifications filter` now says when a dimension came from the shipped default.
