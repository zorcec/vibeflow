# Architecture Decision Records

Start here. Each row is a binding rule. Details live in the linked file.
Code points at these files with `ADR-NNNN`.

| id | title | status | date | rule in one sentence | pins |
|----|-------|--------|------|----------------------|------|
| [0001](0001-v0-project-changelog-cli-local.md) | v0 project/changelog are CLI-local | accepted | 2026-10-25 | `GET /api/v0/project` and `/api/v0/changelog` exist only on the CLI-local server — never add them remotely, never delete them as unused. | `packages/cli/tests/e2e/openapi-ship.test.ts` |
| [0002](0002-online-writes-stay-online.md) | Online writes stay online | accepted | 2026-10-25 | Online writes never touch the local store; only `push`/`pull` materialise it. | `packages/cli/tests/e2e/tasks-online-write-effects.test.ts` |
| [0003](0003-commit-task-shared-resolve.md) | One shared local-task resolve | accepted | 2026-10-25 | Every short-id resolution goes through `resolveLocalTask`; a second path must never appear. | `packages/cli/tests/e2e/tasks-commit-pathspec.test.ts` |
| [0004](0004-gates-run-locally.md) | Gates run locally | accepted | 2026-10-25 | No remote CI: the pre-commit and pre-push hooks are the gates, releases ship locally. | `.husky/pre-commit` |
| [0005](0005-project-scoped-auth.md) | Auth is project-scoped | accepted | 2026-10-25 | Auth resolves per project from the repo pointer plus user-scoped credentials — never a machine-global token. | `packages/cli/tests/e2e/tasks-online-write-effects.test.ts` |
| [0006](0006-agent-hooks.md) | Agent hooks are operation-owned child processes | superseded by ADR-0007 | 2026-11-05 | After-hooks emit per confirmed durable effect from the owning operation, run as child processes with replace-not-merge defaults — never in-process, never merged. | `packages/cli/tests/integration/hooks-package.test.ts` |
| [0007](0007-tool-keyed-hooks.md) | Agent hooks are keyed by TOOL, defaults ship in-package | accepted | 2026-11-06 | One hook file per `<tool>.<phase>` over every CLI command + every MCP tool; envelope v2 (`tool`/`surface`/`before|after`); shipped defaults read in place from `dist/hooks/defaults/`, never materialised into `$HOME`. | `packages/cli/tests/e2e/hooks-tool-keys.test.ts` |
| [0008](0008-agents-are-board-rows.md) | An agent is a durable board row; presence is never stored | accepted | 2026-12-12 | An agent is a row (name = identifier, one orchestrator, presence computed and never stored); the front door is a decision, coordination is tool calls, and the ticket is the artifact — and create-time defaults (`notify` by role) live in the shared module so no surface can answer differently. | `packages/cli/tests/integration/stream-agent-identity.test.ts` |
| [0009](0009-local-team-cap.md) | The local team is one orchestrator + one worker | accepted | 2026-12-13 | A local board is capped at one orchestrator + one worker (`LOCAL_TEAM_MAX_AGENTS`), refused as `LOCAL_TEAM_FULL` in the registry writer and never in the panel; existing rows are grandfathered (the cap refuses an addition, never deletes or hides one) and the hosted board stays unlimited. | `packages/cli/tests/playwright/local-team-cap.test.ts` |

How to add a decision: copy `TEMPLATE.md` to `NNNN-short-name.md`, fill it in,
add one row above, and leave a one-line pointer in the code it governs.
