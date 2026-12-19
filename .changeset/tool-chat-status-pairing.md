---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/shared": patch
"@vibeflow-tools/ui": patch
---

Finished tool calls in an agent chat now show as finished.

Pi reports a tool execution as two events — `tool_execution_start` and `tool_execution_end` — and both harnesses now carry pi's `toolCallId` as an optional `callId` on the tool frame. The chat transcript pairs an end frame (`ok`/`error`) with its start frame (`running`) into ONE call instead of drawing two rows, so a completed tool no longer leaves a forever-running row, the grouped run's count is the real number of calls, and the pulse stops when the call settles. Frames without an id pair by tool name, and an end frame whose start was trimmed from the replay window still renders as a settled call.
