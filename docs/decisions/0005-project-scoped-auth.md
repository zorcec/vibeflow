# ADR-0005: auth is project-scoped, never machine-global

- Status: accepted
- Date: 2026-10-25
- Governed: `packages/cli/src/auth/`
- Reviewed: 2026-12-21 (the enclosing-project walk stops at a directory that carries its own `.vibeflow` store, ticket jtpq1sf10m3zxl8flrhu14hv: a nested local project — e.g. a frozen demo board inside a linked repository — resolves local instead of inheriting the enclosing pointer; a nested project with its own pointer still answers itself, and a plain subdirectory still walks up)
- Reviewed: 2026-12-20 (re-read after `auth logout` started resolving the enclosing project the same way as `resolveProjectAuth`, ticket jqo1ywl9m2g6yfrdd0bfnh69: logout now follows the 2026-12-10 walk-up instead of reading only the cwd's pointer, so it clears the credential for — and with `--unlink` removes — the nearest ancestor's pointer; resolution itself is unchanged)
- Reviewed: 2026-12-13 (re-read after the legacy-token notice moved from stdout to stderr, ticket utmnjlcvwsv5ofyy51s6yu5b: the notice still names the retired `~/.vibeflow/token` and nothing reads it, so resolution is unchanged — only the stream the diagnostic uses, so `--json` stdout and the MCP stdio protocol stay clean)
- Reviewed: 2026-12-10 (a subdirectory resolves to its ENCLOSING project, ticket jnvy30lo180ttvxklp0m9vai: `resolveProjectAuth(dir)` still reads a pointer and never an ambient token, but when `dir` itself holds none it now walks up like git and adopts the nearest ancestor's pointer + credential — the scope uncle changed: the resolved `projectDir` is that ancestor, so the board-scope header and the feed's board id follow it. Explicit flags and env vars still win, and a directory with no linked ancestor still resolves local)
- Reviewed: 2026-11-27 (re-read after the push surfaces in `auth/login.ts` began stamping `X-Vibeflow-Agent`, ticket uge57p8j — that header names the caller's agent for echo suppression and never feeds `resolveProjectAuth`, so the decision is unchanged)
- Reviewed: 2026-11-23 (re-reviewed with the 73cb9048 fix (refusal is a property of the command) and its online-read e2e — decision unchanged)
- Reviewed: 2026-11-09
- Decided by: owner (ticket a93bfdc8c858ed0aa5cc60aa56e328)

## Background

One `~/.vibeflow/token` flipped every project on the machine online. Resolution must come from the project's own pointer, with secrets user-scoped per host.

## Decision

`resolveProjectAuth(projectDir)` is the only resolution: repo pointer plus user-scoped credentials keyed by apiUrl. No pointer means local; a pointer without a credential refuses, never silent local.

A directory INSIDE a linked project is part of that project: when `projectDir` holds no pointer of its own, resolution walks up to the nearest ancestor that does (2026-12-10, ticket jnvy30lo180ttvxklp0m9vai) and adopts BOTH its pointer and its project dir, so every downstream board-scoped read agrees. The walk STOPS at a directory that carries its own `.vibeflow` store (2026-12-21, ticket jtpq1sf10m3zxl8flrhu14hv): that directory is a project of its own — like `.git` for git — so a nested local board (a demo store) resolves local and never inherits the enclosing board's pointer. `auth logout` resolves its target the same way (2026-12-20, ticket jqo1ywl9m2g6yfrdd0bfnh69): the directory's own pointer, else the nearest ancestor's — default logout clears that pointer's credential, `--unlink` removes that pointer. This refines "project-scoped" rather than weakening it: it still never falls back to a machine-global token.

## What follows from it

Reversing this needs a global read plus deleting the pins below, in the same commit. The legacy token stays retired: noticed, never read.

"Refuses" is a property of the COMMAND too, not only of the resolver: a CLI command resolves its access once per invocation (`auth/mode.ts:resolveCommandAccess`) and stops with `NOT_CONNECTED` before any branch runs. `getMode()` alone folds the unlinked state into "local", and a command that trusted it printed `✓ Task created` for a write that landed in the local store of a project that declares itself online (ticket 73cb9048).

## Pins

- Pins: `packages/cli/tests/unit/auth/project-auth.test.ts`
- Pins: `packages/cli/tests/unit/auth/mode.test.ts`
- Pins: `packages/cli/tests/unit/mcp/session-retarget.test.ts`
- Pins: `packages/cli/tests/e2e/tasks-online-write-effects.test.ts`
- Pins: `packages/cli/tests/e2e/legacy-token-stdout-purity.test.ts`
- Pins: `scripts/check-no-credentials.mjs`
