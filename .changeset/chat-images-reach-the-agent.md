---
"@vibeflow-tools/shared": minor
"@vibeflow-tools/cli": minor
"@vibeflow-tools/ui": minor
---

Images pasted into a chat now reach the agent.

The image bytes travel with the message, once: up to three images per message (`png`, `jpeg` or `webp`, about 1 MB each) through the connection the board already has — no upload store, no signed URL, no second fetch that can fail. The board enforces the caps, keeps the bytes out of the transcript replay, hands them to the harness, and the agent receives the image itself, so you can show a screenshot instead of describing it.
