---
"@vibeflow-tools/cli": minor
"@vibeflow-tools/shared": minor
"@vibeflow-tools/ui": minor
---

The Team panel shows a live, honest per-agent status: working, available or unavailable.

The board pings each attached agent over the existing stream socket (~10-15 s, jittered) and timestamps each pong; the harness answers `pong`. `working` is derived server-side from stream events (an active turn or running tool), `available` means attached and answering pings, and `unavailable` means no pong for 3 intervals (~36 s) or a closed socket — the registry row stays listed. Attaching also reconciles the registry: an authenticated attach guarantees a Team panel row. `agents list --json` carries the same `status` field as the panel.
