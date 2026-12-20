---
"@vibeflow-tools/cli": patch
---

The Team panel no longer offers an add-agent form, and a press outside the panel dismisses it.

- The name input and Add button duplicated the CLI write path: agents are created with
  `vibeflow agents add --name <name>` (the MCP surface has no add-agent tool), so the browser
  door was removed while the CLI door stayed. The empty state still shows the copyable
  `vibeflow agents add --name <name>` command — now the panel's only discovery path to adding
  an agent. Promote, remove, the notify toggle, the per-row model editor, chat and refusal
  display are unchanged.
- A press anywhere outside the Team panel dismisses it (inside presses — a row control, an
  inline editor — never do; the header Team toggle still closes it without its own mousedown
  reopening it).
