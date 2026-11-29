---
"@vibeflow-tools/cli": patch
"@vibeflow-tools/ui": patch
---

An HTML attachment now previews INSIDE the preview modal — a fully sandboxed iframe (`sandbox=""`: unique origin, no `allow-scripts`, no `allow-same-origin`, so stored HTML renders but never executes against the app) — instead of opening in a new tab as a `blob:` URL. Saving that tab named the file after the blob's v4 id (`8257bad7-78ad-483e-9720-ec706849d407`) instead of the real name; the modal's `download={name}` link is now the only download, so the saved name and bytes are the file's own. The local board and the hosted board take the same path (parity), `FileItem`'s "Open in new tab" label becomes "Preview" (it no longer opens a tab), and both boards' CSP gains one directive — `frame-src 'self' blob:` — because `default-src 'self'` blocked `blob:` framing; the frame is sandboxed, `frame-ancestors 'none'` is untouched, and the addition mirrors the existing `img-src … blob:` precedent. Pinned by a real-browser e2e (sandbox attributes, single page, `suggestedFilename() === file.name`, sha256 equality), a ui unit test, and CSP pins on both boards.
