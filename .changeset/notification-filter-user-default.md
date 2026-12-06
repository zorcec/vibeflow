---
"@vibeflow-tools/cli": patch
---

A standing notification filter can now live in the user's home: `~/.vibeflow/notifications-filter.json`, same schema as the project file. It applies to every project, so an agent that works across many repos configures its subscription once. Precedence is per dimension — flags beat the project file, the project file beats the user file, and an explicit `[]` in the project clears the user's constraint for that project. `--no-filter` / `--filter-reset` bypasses BOTH files; a broken user file warns once and names itself instead of silently following unfiltered.
