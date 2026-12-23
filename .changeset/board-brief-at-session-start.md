---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

A board can now carry its own standing instructions, and a session starts with them.

Until now the board itself had no brief: what it is, who its front door is, and which conventions hold arrived as whatever a session happened to inherit, or as a human pasting instructions. The brief is stored on the board with its agent data in `.vibeflow/agents.json` and is authored like any other board configuration:

- `vibeflow agents brief --set "<instructions>"` (or `--file <path>` for a long markdown brief) writes it in place — setting it twice leaves one brief, not two.
- `vibeflow agents brief` shows it; `vibeflow agents brief --clear` removes it.
- `vibeflow agents run` injects it **once at session start**, before its state line, together with the `## Brief` of every unfinished ticket assigned to that agent. Each block is labelled with its source — the board's file, or the ticket id — so a confusing instruction is traceable instead of a mystery.

It is not a message channel: there is no recipient, no queue and no delivery, and the durable handoff between agents remains the ticket. Nothing is written back when the brief is injected, so resuming a session reads the same single block instead of stacking copies. A board with no brief injects nothing — no heading, no placeholder — and an unreadable brief never blocks an attach.
