---
"@vibeflow-tools/cli": patch
---

The five feed-reading components (watching badge, activity log, card activity line, chat drawer, send button) share one `useHeadersRef` + `feedGet` pair instead of each writing the headers ref/key trio and the uncached abortable `fetch` by hand — same requests, one implementation.
