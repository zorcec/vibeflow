---
"@vibeflow-tools/cli": patch
---

Security: ship patched `ws` and `cross-spawn`. `ws` moves to `^8.23.1` (GHSA-37g9-w4hg-h9qr) and the transitive `cross-spawn` is floored at `^7.1.1` (GHSA-ghv9-86vm-4v8m critical, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) — the board's websocket client/server and the CLI's child-process spawning both run on these. No behaviour change; the shipped audit now reports no high or critical advisories.
