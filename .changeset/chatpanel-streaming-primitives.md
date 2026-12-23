---
"@vibeflow-tools/ui": patch
---

`ChatPanel` gains three streaming primitives for chat hosts: an optional `thinking` prop that shows the animated pulsing-dots indicator while the host waits on the agent, a view-only hint that replaces the dead send button when the panel is disabled ("view only — the agent accepts no input here"), and markdown replies — message text and streaming text render a safe subset (bold, italic, inline code, fenced code blocks, lists, links) parsed to React elements with no HTML passthrough, so HTML-looking input always renders as literal text.
