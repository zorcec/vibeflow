---
"@vibeflow-tools/cli": patch
---

Hook diagnostics written to stderr now carry the `hook <tool>:` prefix on every line, including when several lines arrive together or the final line has no trailing newline.
