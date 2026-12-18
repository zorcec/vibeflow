---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The board chat dock no longer hides behind overlay panels and switching agents ends the previous chat.

- With a chat docked open on the right, the task detail and activity panels now sit to the left of the dock instead of covering it. The dock width is one shared constant (`AGENT_CHAT_DOCK_WIDTH`) used by the dock and the hosts.
- Opening another agent's chat while one is already open closes the previous chat first, so its session ends instead of staying alive behind the new one.
