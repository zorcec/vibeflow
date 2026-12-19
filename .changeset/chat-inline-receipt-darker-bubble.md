---
"@vibeflow-tools/ui": minor
---

Chat: the delivery status is inline with the user message and the user bubble is darker.

The sent / delivered / read ticks used to sit in their own footer row under the text, adding a line of height to every user message. They now trail the last text line estamp-style inside the message (`display: inline-flex`, no added bubble height), with the hover status word floating above the ticks so it never re-wraps the message. The server-derived semantics are unchanged — one tick sent, two delivered, two in accent blue read — and the accessible `Message status: …` name and testids stay. The user bubble switches from the near-invisible `accent-soft` wash to 30% accent mixed over the panel surface (11.5:1 text contrast in dark, 10.1:1 in light), so the user line reads as its own bubble in both themes.
