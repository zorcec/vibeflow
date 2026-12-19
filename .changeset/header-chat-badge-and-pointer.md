---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The header chat badge now matches the other header buttons, and every enabled button shows a pointer cursor.

- `AgentFrontDoorChip` renders through the shared ghost `Button` with the same `h-7 rounded-lg` / `kb-action-btn` styling as `HeaderActionButton`, so it sits in the header row as a peer of the Team and Members buttons.
- Tailwind v4's preflight sets `button { cursor: default }`; the shared `kanban.css`, the CLI `overlay.css` and the hosted web `globals.css` now give every enabled `button` (and `[role="button"]`) `cursor: pointer`, while disabled controls keep a non-pointer cursor.
