---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The Team panel is minimal, and the header's front-door chip becomes a chat badge.

- The Team panel lists agents as compact single-line rows in a narrow panel: presence, name, role, and small icon actions (chat, notify, promote, remove), with harness detail moved to tooltips and the long explanation reduced to one line.
- The header's front-door chip is replaced by the chat badge style (chat glyph and the agent's name, no presence dot) and is shown only while the orchestrator is connected; an offline or seed-only front door renders nothing, and the intercom launcher follows the same connected-only rule.
