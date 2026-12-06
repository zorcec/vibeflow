---
"@vibeflow-tools/cli": patch
---

`vibeflow notifications filter` — set the follower's subscription without hand-editing JSON. Bare reads like `--show` and prints the effective value per dimension plus where it came from (`flag` / `project` / `user`), so the command can never disagree with what the follower runs. `--set dim=v1,v2` replaces a dimension (comma = OR, `dim=` clears), `--add dim=v` appends and dedupes, `--unset dim` removes, `--clear` empties the filter, `--check` validates and exits 2 on a problem without writing, and `--global` targets the user-level `~/.vibeflow/notifications-filter.json`. Every value is validated with the follower's own rule before anything is written — a bad value refuses the entire write rather than half-applying a filter — unknown keys already in the file survive a rewrite, and the file is replaced atomically.
