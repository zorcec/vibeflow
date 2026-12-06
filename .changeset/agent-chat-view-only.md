---
"@vibeflow-tools/ui": patch
"@vibeflow-tools/cli": patch
---

A chat with an agent that does not accept typed input now says so: the composer is disabled and labelled "This agent is view-only" instead of accepting lines that would be dropped. Agents declare this themselves — `vibeflow agents chat --stream --input off`.
