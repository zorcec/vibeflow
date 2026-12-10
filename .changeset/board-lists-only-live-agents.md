---
"@vibeflow-tools/ui": patch
---

The board's agent list only offers agents that can actually answer.

A follower whose stream socket is gone stays registered for up to 90 seconds, and its row used to stay in the watching popover after that — looking like a live target for a click that could only fail. The list now shows agents that are streaming, the badge counts them, and any hidden follower is still accounted for ("N not streaming", with the agents named in the tooltip).

The chat panel's stylesheet is also published as a package entry point (`@vibeflow-tools/ui/chat-panel.css`) so a host rendering `ChatPanel` itself can load the one source of its rules instead of shipping an unstyled panel.
