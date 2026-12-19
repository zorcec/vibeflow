---
"@vibeflow-tools/cli": patch
---

`tasks` no longer tells remote-board users to run the local-only `--normalize` for rows it cannot repair.

Remote task rows always carry `links: []` when a task has no links, and the CLI's record projection turned that empty array into an in-memory `drop-empty-links` repair — so every remote listing printed a recurring "repaired in memory (disk unchanged)" notice naming row ids that local `tasks --normalize` could never touch. The projection now omits empty `links`, and compatibility repairs on remote rows are silent; genuine quarantine still warns.

When advice is shown it is board- and id-accurate: the repaired notice still appears for local drift and names exactly the ids `--normalize` can fix, while a remote quarantine notice says the record lives on the remote board and no longer points at the local normalize command.
