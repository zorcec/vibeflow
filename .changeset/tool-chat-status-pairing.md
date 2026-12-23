---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/shared": patch
"@vibeflow-tools/ui": patch
---

Finished tool calls in an agent chat now show as finished.

Each tool execution arrives as two events — start and end — and the transcript drew them as two rows, leaving a forever-running row behind every completed call. The chat now pairs an end event (`ok` / `error`) with its start (`running`) into ONE call, so a completed tool shows as done, the grouped run's count is the real number of calls, and the pulse stops when the call settles. An end event whose start was trimmed from the replay window still renders as a settled call.
