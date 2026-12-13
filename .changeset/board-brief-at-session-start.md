---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
---

The board can now carry its own instructions, and a session starts with them.

A board's agents were durable rows but the board itself had no standing brief:
what it is, who its front door is, which conventions hold arrived as whatever a
session happened to inherit, or as a human pasting instructions. The brief is now
an **artifact on the board** — stored with the board's agent data in
`.vibeflow/agents.json`, authored and edited like any other board configuration:

- `vibeflow agents brief --set "<instructions>"` (or `--file <path>` for a long
  markdown brief) writes it in place — setting it twice leaves one brief, not two.
- `vibeflow agents brief` shows it; `vibeflow agents brief --clear` removes it.
- `vibeflow agents run` injects it **once at session start**, before its state
  line, together with the `## Brief` of every unfinished ticket assigned to that
  agent. Each block is labelled with its source — the board's file, or the ticket
  id — so a confusing instruction is traceable instead of a mystery.

It is not a message channel: there is no recipient, no queue and no delivery, and
the durable handoff between agents remains the ticket (ADR-0008). Nothing is
written back when the brief is injected, so resuming a session reads the same
single block instead of stacking copies. A board with no brief injects nothing —
no heading, no placeholder — and an unreadable brief never blocks an attach.
