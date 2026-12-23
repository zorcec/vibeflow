# @vibeflow-tools/api-core

## 0.3.0

### Minor Changes

- 7666755: **A muted agent's follower is now actually muted**, and `list_agents` answers on a linked board.

  `vibeflow notifications --follow` now says which agent it is reading for — `$VIBEFLOW_ACTOR`, the same identity `claim_next_task` and `tasks --mine` use — so a muted agent's follower is refused with `NOTIFY_DISABLED` and a line naming the agent and the change that ends the mute; the follower keeps retrying every 60 seconds instead of looping. With no identity set, nothing is sent and the read stays anonymous. A local board enforces the same rule from `.vibeflow/agents.json`.

  `list_agents` now reads the project's own board — the linked board when the project is linked, the local file otherwise — and returns the same rows, the same computed `live` and the same `frontDoor`. An offline agent is still listed with `live: false`: presence never filters the roster. `delegate_task` validates its target against that same roster before it writes, so a name from a stale local list no longer assigns a ticket to nobody; a board that cannot be read is a refusal, never an empty roster.

- d7944f1: `list_tasks` and `vibeflow tasks` can now filter by who a ticket is ASSIGNED to, and `user` says what it actually does.

  The board has two people-shaped fields and the tooling described them as one: `author` is who created the ticket, `agent` is who the ticket is delegated to. `user` has always filtered the author, but `list_tasks` called it an "assignee match" — so an agent that asked "what is assigned to Ana" got the tickets Ana _wrote_, which is a different set and silently so.

  - `vibeflow tasks --assignee <name>` / `list_tasks {assignee}` filters the ticket's `agent` field, normalised like the agent registry (trimmed, inner whitespace collapsed, lowercased), so `' Ada '` and `ada` are one agent on both sides.
  - `vibeflow tasks --mine` / `list_tasks {mine}` is shorthand for `assignee = $VIBEFLOW_ACTOR` — your board identity, the same one `tasks --next` claims with. With `VIBEFLOW_ACTOR` unset it is refused (`MINE_REQUIRES_ACTOR`) instead of answering with the whole board, which a caller could not tell apart from "all of this is mine".
  - `user` keeps filtering the author, unchanged on purpose. Only the description was wrong, and it now says "author".

- e7185f2: `steer_agent` — a correction into a worker's RUNNING turn, and the rule that keeps it honest.

  The tool is live only and stores nothing: there is no message store and no queue, so a target with no live socket is answered with the two board acts that replace a message — `delegate_task` to assign the work, or a ticket/brief edit — and that answer is a success, not an error. Every refusal has a name:

  - `STEER_NOT_DOWNWARD` — resolved from the caller's own registry row via `$VIBEFLOW_ACTOR`, so worker → orchestrator and worker → peer are refused rather than dropped;
  - `STEER_INPUT_DISABLED` — the same `stream.input` permission the human chat path needs, off by default;
  - `STEER_ALREADY_THIS_TURN` — one per turn; a second correction waits instead of piling up;
  - `STEER_TASK_NOT_STATED` — a scope-changing steer must name a ticket the worker already owns, and the caller edits it in the same act — the tool never writes the ticket.

  The steer reaches the agent on the same path human chat input uses, so a harness needs no second code path to be steerable; the transcript shows it as a system frame naming the caller, never as a line the human typed.

  Also fixed on the way: `.vibeflow/config.json`'s `stream` field is now typed as the two shapes it actually has (`boolean` or `{ extension, input }`), and `agents chat --stream/--no-stream` no longer collapses the object shape to a boolean — which would have silently wiped the project's `input` permission.

### Patch Changes

- 3d80884: The published API spec now documents the notification feed's query parameters.

  `GET /api/v0/notifications` accepted `since`, `limit`, `wait` (long-poll) and the subscription filters, but the emitted OpenAPI operation declared `"parameters": []` — a client generated from the spec could not poll incrementally, could not long-poll, and could not filter.

  The generated spec now declares them all: `since` (string, date-time), `limit` and `wait` (integer, with the documented default, clamp and long-poll semantics), and the seven subscription dimensions (`taskId`, `type`, `status`, `agent`, `actor`, `taskType`, `mention`) as repeatable string sets — repeats are OR within a dimension, AND across them, and a `!` prefix excludes.

## 0.2.2

### Patch Changes

- 763a3db: Needs-attention flag on tasks. `tasks --edit <id> --set-attention --comment "<reason>"` flags a task (amber "Needs attention" badge on the card, child rows and detail header); `--set-attention` without `--comment` is refused with `E_USAGE` since the comment carries the reason. `--clear-attention` clears the flag with no comment. MCP `update_task` gains matching `setAttention` / `clearAttention` inputs with the same comment requirement and refusal codes. The flag change reads in the activity feed as an `attention` change row (clear to flagged) next to the reason comment. The field flows end to end: task type, record schema, online PATCH body, remote-task-store round-trip, kanban merge, and field diff.

## 0.2.1

### Patch Changes

- 8cd2ea1: Sync hosted MCP tool declarations with the CLI manifest (TDQS follow-up): claim_next_task, get_file and pull descriptions plus create_task/update_task (--fields), attach_file (--attach) and pull (--prefer-local) cliRef flags now match `packages/cli/src/mcp/manifest.ts`, so remote clients see the same usage tips as local ones. No behavior change.

## 0.2.0

### Minor Changes

- ac668a9: BREAKING: removed the `export_prompt` MCP tool. Its single-task read is covered by `get_task` and its human render by `vibeflow tasks --get`; callers needing the old multi-task dump can loop `get_task` over the ids from `list_tasks`. The remaining 11 tool descriptions now name sibling routing, disclose behavior annotations cannot express (claim null contract, attach overwrite-in-place, verify codes, dryRun previews), and the input schemas document previously undocumented fields.
- 65d08e5: Two new v0 batch-import operations: `POST /api/v0/tasks/batch` creates up to 100 tasks per chunk with per-item results in request order (one bad item never sinks the batch); `GET /api/v0/tasks/batch` is the preflight probe reporting remaining capacity before the first POST. Additive only — no existing operation changed.
