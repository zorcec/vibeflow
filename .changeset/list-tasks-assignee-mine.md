---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/api-core": minor
---

`list_tasks` and `vibeflow tasks` can now filter by who a ticket is ASSIGNED to, and `user` says what it actually does.

The board has two people-shaped fields and the tooling described them as one: `author` is who created the ticket, `agent` is who the ticket is delegated to. `user` has always filtered the author, but `list_tasks` called it an "assignee match" — so an agent that asked "what is assigned to Ana" got the tickets Ana *wrote*, which is a different set and silently so.

- `vibeflow tasks --assignee <name>` / `list_tasks {assignee}` filters the ticket's `agent` field, normalised exactly like the agent registry's unique key (trimmed, inner whitespace collapsed, lowercased), so `' Ada '` and `ada` are one agent on both sides.
- `vibeflow tasks --mine` / `list_tasks {mine}` is shorthand for `assignee = $VIBEFLOW_ACTOR` — your BOARD identity, the same one `tasks --next` claims with, not the echo identity `pi-1234`. With `VIBEFLOW_ACTOR` unset it is refused (`MINE_REQUIRES_ACTOR`) instead of answering with the whole board, which a caller could not tell apart from "all of this is mine".
- `user` keeps filtering the AUTHOR, unchanged on purpose: the worker loop the skills teach depends on it. Only the description was wrong, and it now says "author".
