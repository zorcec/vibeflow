---
"@vibeflow-tools/cli": patch
---

`vibeflow auth logout` now works from a subdirectory of a linked project.

Every other command walks up like git and finds the enclosing project's board link; `auth logout` read only the current directory, saw no link, answered "This project is not linked to a board — nothing to log out", and cleared nothing. It now resolves the same enclosing project: a plain logout removes the credential for that project's host, and `--unlink` removes the project's board link (both print which project was resolved when it differs from the working directory).
