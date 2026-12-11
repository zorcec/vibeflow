---
"@vibeflow-tools/ui": patch
---

Tool calls now belong to the agent message they came from.

A turn's tool calls render inside its bubble as a quiet footer instead of as their own line between messages, so a conversation is one row per thing the agent said — not an alternating stack of "2 tools" lines and blank bubbles. A turn that has produced only tools still gets one row (there is no message yet to belong to), and the empty settle frame a harness sends at the end of a turn no longer draws an empty bubble at all.
