---
"@vibeflow-tools/ui": minor
---

Chat: the delivery status sits inline with the user message, and the user bubble is darker.

The sent / delivered / read ticks used to sit in their own footer row under the text, adding a line of height to every user message. They now trail the last text line inside the message, with the hover status word floating above the ticks so it never re-wraps the message. The tick meanings are unchanged, and screen readers still announce `Message status: …`. The user bubble is now a clear accent-tinted bubble in both themes (11.5:1 text contrast in dark, 10.1:1 in light) instead of a near-invisible wash.
