---
"@vibeflow-tools/ui": patch
---

A chat panel remembers what was said.

Closing the panel and opening the agent again shows the conversation instead of an empty window, and reloading the page keeps it: the transcript is cached per agent for the life of the tab, so it never leaves the machine and never outlives the browser session. An earlier conversation stays above a newly opened one, and a browser where storage is full or disabled degrades to the previous behaviour instead of breaking the panel.
