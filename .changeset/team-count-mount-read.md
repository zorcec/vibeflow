---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The header's Team count is right on the first paint: the roster is read once on mount even while the team panel is closed, and only the gentle 5 s refresh stays gated on the panel being open (the idle board still makes no further requests).
