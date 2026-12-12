---
"@vibeflow-tools/shared": minor
"@vibeflow-tools/cli": minor
"@vibeflow-tools/ui": minor
---

Images pasted into a chat now reach the agent.

The bytes travel with the line, once: base64 inside the viewer-input frame (capped at three images, `image/png|jpeg|webp`, ~1 MB each) through the board the human is already connected to — no upload store, no signed URL, no second fetch that can fail. The board validates the caps in one place (`@vibeflow-tools/shared`), keeps the bytes OUT of the replay ring (which is byte-capped: the echoed frame records only that images came), hands them to the harness, and the pi extension turns them into `ImageContent` parts, so `sendUserMessage` gives the model the screenshot itself.
