---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

The stream panel now separates thinking from the reply. The extension reads each chunk's stream type, so reasoning arrives as an animated "thinking" status instead of being streamed as the answer — and the settled message carries only the actual reply text. Consecutive output chunks render as one flowing block of text instead of a line per chunk, and a final message that repeats what you already read is not shown twice.
