---
"@vibeflow-tools/cli": patch
---

A notification follower reports a broken feed instead of dying in a loop.

`vibeflow notifications --follow` exited on a terminal board failure (a 403 from a mis-pointed install, an expired credential), and the pi extension restarts a follower that exits — so one stale credential became an endless "stopped (exit 1) — restarting" stream in the footer. A follower now stays up, says what failed once, and retries every minute; the same process recovers as soon as the cause is fixed. The extension also reports the follower's stderr reason, waits for a child to survive fifteen seconds before resetting its restart ladder (a notice line printed just before a crash used to reset it every second), and installs for the nearest enclosing project instead of whatever directory `setup pi` happened to run in.
