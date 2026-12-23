---
"@vibeflow-tools/cli": patch
---

The chat composer's paperclip now opens an image file picker.

Clicking the paperclip left of the chat input used to do nothing: it was a decorative element while only clipboard paste could attach an image. It is now a real **Attach images** button that opens a file picker; the chosen files join the same preview strip and send payload as pasted images, the picker resets so the same file can be chosen again, and paste keeps working. The control stays locked with the composer when chat is view-only or closed.
