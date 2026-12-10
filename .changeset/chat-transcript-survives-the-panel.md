---
"@vibeflow-tools/ui": patch
---

A chat panel remembers what was said.

Closing the panel and opening the agent again shows the conversation instead of an empty window, and reloading the page keeps it: the transcript is cached per agent for the life of the tab, so it never leaves the machine and never outlives the browser session. The panel's own chat continues from its cache when the board hands back the same chat (replayed frames are deduped), and an earlier conversation stays above a newly opened one, which is what the two-cache bound is for. A cache that cannot be written — full or disabled storage — degrades to the previous behaviour rather than breaking the panel.
