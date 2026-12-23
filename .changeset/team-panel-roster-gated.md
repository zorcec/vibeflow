---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The Team panel reads and refreshes the agent roster only while the panel is open. A closed panel makes zero requests, so an idle board stays silent instead of polling the agents endpoint every 5 s; statuses still flip live while the panel is open.
