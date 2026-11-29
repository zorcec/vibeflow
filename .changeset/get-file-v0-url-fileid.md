---
"@vibeflow-tools/cli": patch
---

`get_file` (CLI and MCP) no longer answers `FILE_NOT_FOUND` for a file the task lists. The hosted task-files list deliberately carries no `id` — the fileId rides inside each row's `url` — but the download request rebuilt the path from the bare filename, and the download route resolves by `taskFiles.id` only, so every name-addressed fetch 404'd. The client now reads the fileId out of the row's `url` (falling back to `id`/`fileId`, then to the name for a row that carries none), matches a caller-supplied fileId against that same address, and sends the same `X-Vibeflow-Scope` board scope the rest of the v0 reads send. Pinned by a regression test: a row the list hands out is a row the download fetches, byte-identical, while a genuinely absent file still answers `FILE_NOT_FOUND`.
