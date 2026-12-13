---
"@vibeflow-tools/cli": patch
---

Docs audited against the binary: every command and flag the agents epic added, its
default output, and each documented example run for real.

`packages/cli/README.md` now covers the surface a user actually types:
`vibeflow agents` (registry + local cap + `run`/`chat`/`brief`/`status`),
`vibeflow notifications` (the six `--filter-*` dimensions, `--no-filter`, the
precedence rungs), and the `tasks` flags that had no home — `--assignee`,
`--mine`, `--decompose`, `--aggregate`, `--override`, `--require-result-block`,
`--children`, `--all`, `--search`. Two documented examples were WRONG and are
fixed: the default listing is 20 tasks (not "5 most recent"), and
`--limit 0` does not mean "all" — it resolves to the default 20 and says so, so
the example is `--all`. `agents run`'s section now names the local
`one orchestrator + one worker` cap (`LOCAL_TEAM_FULL`), the `--worktree` line
`run` prints before its state line, `--worktree-clean`, `--board`,
`--role`/`--local`/`--online`, and the one-name rule behind `--force`.

`docs/agent-hooks.md` claimed 36 tool keys and was missing eleven registered ones
(`agents.chat`, `agents.list`, `agents.add`, `agents.delegate`, `agents.promote`,
`agents.remove`, `agents.front`, `notifications.filter`, `list_agents`,
`delegate_task`, `steer_agent`) — the table is now the registry's own 48 keys.
The CLI README's "all 13 MCP tools" was the same drift: there are 18.

`docs/api/v0-contract.json` still called the subscriber roster "the board's
Watching roster"; that badge was deleted (`c4adb012`), so the summary now says
"the streaming-agent roster" and the OpenAPI artifacts were regenerated from it
(never hand-edited).

The shipped `vibeflow-worker` skill said a result block with `blocked: ""` is
"refused" — the submit actually LANDS and the block is the part refused, so it
now says that, and points at `--aggregate` counting the child as having no block.
