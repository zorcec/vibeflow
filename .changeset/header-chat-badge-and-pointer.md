---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The header chat badge now matches the other header buttons, and every enabled button shows a pointer cursor.

- The front-door chat badge renders with the same ghost button styling as the Team and Members buttons, so it sits in the header row as a peer instead of a differently-shaped control.
- Every enabled `button` (and `[role="button"]`) now shows `cursor: pointer` on the board and the overlay; disabled controls keep a non-pointer cursor.
