---
"@vibeflow-tools/cli": patch
---

`vibeflow auth logout` resolves the enclosing linked project the same way every other command does, so a subdirectory of a linked project can log out.

`resolveProjectAuth` walks up like git: a directory inside a linked project runs online on the nearest ancestor's board pointer. `auth logout` read only the current directory's pointer, saw none, answered "This project is not linked to a board — nothing to log out", and cleared nothing — so from a subdirectory of a linked project the user could not log out even though `kanban`/`tasks`/`auth status` were online. `auth logout` now walks up to the same enclosing project: default logout removes the credential for that project's host, and `--unlink` removes the enclosing project's board pointer (both print which project was resolved when it differs from the working directory).

Pinned by a unit test and a spawned-CLI e2e test that run logout from a subdirectory of a linked project and fail on the pre-fix code.
