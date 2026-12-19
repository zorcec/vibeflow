---
"@vibeflow-tools/cli": patch
---

The chat composer's paperclip now opens an image file picker.

Clicking the paperclip left of the chat input used to do nothing: it was a decorative span while only clipboard paste could attach an image. It is now a real `Attach images` button backed by a hidden `<input type="file" multiple accept="image/*">`. The chosen files join the same preview-chip strip and send payload as pasted images, the picker resets so the same file can be chosen again, and paste keeps working. The control stays locked with the composer when chat is view-only or closed.
