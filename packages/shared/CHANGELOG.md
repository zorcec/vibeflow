# @vibeflow-tools/shared

## 0.3.0

### Minor Changes

- 3f70d19: Per-agent model: choose which model an agent runs on.

  An agent can now carry an optional model of its own. Unset means the harness default.

  - `vibeflow agents model <name> <model>` sets it; `--clear` returns the agent to the harness default. `vibeflow agents add --model <model>` starts a new agent with a model already set. `vibeflow agents list` prints `· model <model>` only when one is set, and `vibeflow agents list --json` carries `model`.
  - A model that is not one non-empty token (whitespace, control characters, more than 120 characters) is refused with `AGENT_MODEL_INVALID` (422), on the command line and on the board API alike. The board keeps no list of models: a model the harness does not know is the harness's refusal to report.
  - `vibeflow agents chat` and `vibeflow agents run` start the harness with `--model <value>` when the agent has a model; an agent without one starts exactly as before.

- 34069d0: `vibeflow agents run` / `agents chat`: **an authenticated attach registers the agent.**

  There is no longer a manual step. Attaching as a name the board does not know creates the row on that board and then attaches, so the agent appears in the Team panel, the header chip, `list_agents` and `delegate_task` targets with nothing done by hand:

  ```sh
  vibeflow agents run --name Ana
  # registered Ana (worker) — the board lists it now · local board · view-only (stream.input off) · pid 41233 · Ctrl-C to stop
  vibeflow agents run --name Ana
  # attached as Ana · local board · view-only (stream.input off) · pid 41234 · Ctrl-C to stop
  ```

  - an auto-created row is a **worker**, never an orchestrator — the front door stays a human decision (`vibeflow agents promote`, or an explicit `--role orchestrator`);
  - it follows the **by-role wake default**, so a new worker is muted and wakes nobody;
  - an agent the board already knows is **presented, not rewritten**: `role` and `notify` are untouched, and only a differing harness or version is refreshed so drift stays visible;
  - a **refused** registration fails the attach with the board's own code and hint instead of attaching to a row that does not exist — and a name already live on another machine is still refused (`AGENT_ALREADY_LIVE`);
  - read-only commands (`agents list`, `tasks`, `notifications`) register nothing.

  The pi extension keeps registering nothing on purpose: it attaches as `pi-<pid>`, a per-process alias that dies with the session, not a name a human chose. A named attach (`--name`, or `agents chat` under `VIBEFLOW_ACTOR=ada`) is what registers.

- 6df5ee8: A board can now carry its own standing instructions, and a session starts with them.

  Until now the board itself had no brief: what it is, who its front door is, and which conventions hold arrived as whatever a session happened to inherit, or as a human pasting instructions. The brief is stored on the board with its agent data in `.vibeflow/agents.json` and is authored like any other board configuration:

  - `vibeflow agents brief --set "<instructions>"` (or `--file <path>` for a long markdown brief) writes it in place — setting it twice leaves one brief, not two.
  - `vibeflow agents brief` shows it; `vibeflow agents brief --clear` removes it.
  - `vibeflow agents run` injects it **once at session start**, before its state line, together with the `## Brief` of every unfinished ticket assigned to that agent. Each block is labelled with its source — the board's file, or the ticket id — so a confusing instruction is traceable instead of a mystery.

  It is not a message channel: there is no recipient, no queue and no delivery, and the durable handoff between agents remains the ticket. Nothing is written back when the brief is injected, so resuming a session reads the same single block instead of stacking copies. A board with no brief injects nothing — no heading, no placeholder — and an unreadable brief never blocks an attach.

- 007688d: Images pasted into a chat now reach the agent.

  The image bytes travel with the message, once: up to three images per message (`png`, `jpeg` or `webp`, about 1 MB each) through the connection the board already has — no upload store, no signed URL, no second fetch that can fail. The board enforces the caps, keeps the bytes out of the transcript replay, hands them to the harness, and the agent receives the image itself, so you can show a screenshot instead of describing it.

- 812a617: Agent chat messages show sent / delivered / read ticks.

  A line you send in an agent chat now carries WhatsApp-style delivery ticks on your message: one tick = sent (the board accepted the line), two ticks = delivered (the agent's harness took it), two accent-blue ticks = read (the harness has seen it). Hovering the message reveals the status word, and the tick carries the status for screen readers.

  Status is never guessed by the page. The board writes `sent` when it stores your line and `delivered` / `read` only when the harness acknowledges it; a harness that does not acknowledge leaves the line at one tick. Receipts are part of the chat history, so reconnecting or reloading shows the same ticks.

- 2edabaa: The local board gets the Team panel — and a local team of one orchestrator + one worker.

  The panel already existed on a linked board; a local board only had the roster popover. The local board now renders the same shared Team panel from a new header **Team** button: agents, presence, harness, notify, model, notification filter, chat, promote and remove — the same acts in the same panel.

  **The local cap: `LOCAL_TEAM_FULL`.** A local board runs one orchestrator + one worker. A third agent is refused by the board itself with `LOCAL_TEAM_FULL` (409); the message names the cap and the way out — remove a row, or run a bigger team on a linked board.

  **Existing teams are grandfathered.** The cap refuses a NEW addition only: a registry that already holds three agents keeps all three, lists all three and refuses a fourth. Nothing is ever deleted or hidden by the cap.

- 893ac43: The Team panel shows a live, honest per-agent status: working, available or unavailable.

  The board pings each attached agent over the existing stream socket (about every 10-15 s, jittered) and timestamps each pong; the harness answers `pong`. `working` is derived from stream activity (an active turn or running tool), `available` means attached and answering pings, and `unavailable` means no pong for three intervals (about 36 s) or a closed socket — the registry row stays listed. Attaching also reconciles the registry: an authenticated attach guarantees a Team panel row. `agents list --json` carries the same `status` field as the panel.

### Patch Changes

- 1a91e07: `agents add` now picks the `notify` default by role.

  A new worker is created muted and a new orchestrator is woken; an explicit `--notify on|off` still wins in both directions. Previously the command muted nothing locally, so a locally added worker was woken for every event while the same agent created on the board was muted. `vibeflow agents add --help` no longer advertises a flat "(default on)" that contradicts what a worker gets.

- 8a42fb6: The local board's agent API now answers the same contract as a linked board: one field set, one status per refusal, one row order.

  - **A blank name is a validation refusal, not a conflict.** `{"name":"   "}` used to answer `409 AGENT_NAME_TAKEN` — a status that says someone else has it, for a request that collided with nothing. It now answers `422 AGENT_NAME_INVALID`, and `409 AGENT_NAME_TAKEN` is left to real collisions. The status for every refusal code is decided in one place, so no route can pick its own, and `vibeflow agents add` / `agents run` report the same code with a hint that names the actual fix.
  - **Row order is fixed: front door first, then name.** The Team panel used to reorder the same board depending on where it ran — alphabetical on a local board, by insertion on a linked one. The orchestrator now leads (it is the board's front door, a routing decision rather than a row like the others), then every other agent by name, case-insensitively.
  - **One field set for list, create and update.** `notificationFilter` used to be present on `GET` and absent on `POST` for the same agent; every response is now built by one builder.
  - The published API contract and examples were regenerated to match, and the `create-worker` example no longer claims a created worker is woken — a worker is created muted by role.

- ebc6107: Finished tool calls in an agent chat now show as finished.

  Each tool execution arrives as two events — start and end — and the transcript drew them as two rows, leaving a forever-running row behind every completed call. The chat now pairs an end event (`ok` / `error`) with its start (`running`) into ONE call, so a completed tool shows as done, the grouped run's count is the real number of calls, and the pulse stops when the call settles. An end event whose start was trimmed from the replay window still renders as a settled call.

## 0.2.1

### Patch Changes

- 763a3db: Needs-attention flag on tasks. `tasks --edit <id> --set-attention --comment "<reason>"` flags a task (amber "Needs attention" badge on the card, child rows and detail header); `--set-attention` without `--comment` is refused with `E_USAGE` since the comment carries the reason. `--clear-attention` clears the flag with no comment. MCP `update_task` gains matching `setAttention` / `clearAttention` inputs with the same comment requirement and refusal codes. The flag change reads in the activity feed as an `attention` change row (clear to flagged) next to the reason comment. The field flows end to end: task type, record schema, online PATCH body, remote-task-store round-trip, kanban merge, and field diff.

## 0.2.0

### Minor Changes

- 1be4fff: `delta-hash` is no longer re-exported from the package barrel; import it from
  `@vibeflow-tools/shared/delta-hash`.

  The barrel re-export broke the CLI release build outright: `delta-hash` imports
  `node:crypto`, so any consumer touching the index pulled it in — including the
  CLI's browser-target overlay bundle, whose esbuild pass failed with
  `Could not resolve "node:crypto"`. `node scripts/build-atomic.mjs` could not
  complete, which means `vibeflow` could not be built or published at all.

  The subpath export was always the supported entry point; the barrel re-export was
  added later and reintroduced exactly the bundler hazard the subpath exists to
  avoid. Keeping it out of the barrel makes the failure impossible to reintroduce
  by accident.

- 581f5e9: Add `canonicalJson`, `sha256Hex` and `hashTaskRecord` to the shared package.

  The CLI and the web server must serialise a task record identically before comparing
  hashes, otherwise every push marks every task as changed (jsonb does not preserve key
  order). Keeping one implementation in shared removes that failure mode. `canonicalJson`
  is moved verbatim from the private repo's `import-record.ts`, which now re-exports it,
  so the existing comparison in the import route is unchanged.

- 166d9d8: Task descriptions now have one length limit instead of three, and the limit is
  visible before it is hit.

  `TASK_DESCRIPTION_MAX = 20_000` is exported from `@vibeflow-tools/shared` and used
  by every schema that accepts a description. The overlay API previously capped at
  5,000 while the web form capped at 10,000 and Postgres (`text`) capped at nothing
  — so a description accepted by the form was silently refused by the bookmarklet,
  and anything over 10,000 produced a bare `400 Bad Request` with no field, no
  limit and no explanation.

  `MarkdownEditableField` gained an optional `charLimit`: it sets `maxLength` so an
  over-limit submit is impossible by typing or pasting, and renders a
  `N / limit` counter **only near the cap** (revealed in the last 2,000 characters,
  amber in the last 500). Fields without a cap, such as comments, are unchanged.

### Patch Changes

- c4488d7: Accept any non-empty comment author label and preserve commit entries whose SHA is not yet known, without changing canonical task serialization.
- b3eb912: Add shared compression policy (`compression.ts`): the single source of truth for text-artifact brotli eligibility, quality (5), and the shrink rule. Both the CLI uploader and the server at-rest storage implement it from here, so the rules can never drift apart again. Baselines (`baseline-*.json`) are eligible everywhere, matching the server-side rule.

## 0.1.3

### Patch Changes

- d2c57a2: Add `task.comment.update` to the shared live-event contract so an edited comment can propagate to other sessions without a reload. Additive only: shaped exactly like its `task.comment.add`/`task.comment.remove` siblings plus the edited body.

## 0.1.2

### Patch Changes

- 484fc7e: Polished presence UI for live collaboration

  Remote cursor colours now come from a fixed 12-colour palette, so two people in the same description always get easily told-apart colours that stay the same for each person across sessions; the peer-name flag on each cursor keeps a text shadow so it stays readable on the lightest colours. The card activity badge shows a pencil while someone is typing and an eye while they are only viewing, matching the presence line's wording. The presence line in the task panel wraps instead of overflowing on narrow screens. No behaviour changes: presence stays informational and never locks editing.

## 0.1.1

### Patch Changes

- 6a1467e: The SaaS/online task contract now carries the `verified` tri-state instead of dropping it.

  `updateTaskSchema.patch` accepts `verified` as a nullable boolean — `true`/`false` are the agent's verdicts, `null` clears it back to absent, and omitting it leaves the stored value untouched. The CLI's online client (`SaasTask`, `updateSaasTask`) understands the same tri-state, so a local `--verified` / `--verify-failed` / `--unset-verified` is no longer lost on the way to or from the server: `vibeflow push` already ships the raw task JSON, and the server now round-trips the field unchanged. An absent verdict stays absent — it is never coerced to `false`, which would report a never-assessed task as failed verification.
