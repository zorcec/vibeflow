---
"@vibeflow-tools/cli": patch
---

The four subscriber side-calls (register, roster read, status post, unregister) share one `subscriberRequest` helper for the online headers, URL, timeout and transport-failure sentence — each exported function keeps its own result shaping and error parsing (roster row shape, status `code`/`error` envelope, per-call labels), so every message and timeout is unchanged.
