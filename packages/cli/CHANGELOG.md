# Changelog

## 0.30.0

### Minor Changes

- 3f70d19: Per-agent model: choose which model an agent runs on.

  An agent can now carry an optional model of its own. Unset means the harness default.

  - `vibeflow agents model <name> <model>` sets it; `--clear` returns the agent to the harness default. `vibeflow agents add --model <model>` starts a new agent with a model already set. `vibeflow agents list` prints `· model <model>` only when one is set, and `vibeflow agents list --json` carries `model`.
  - A model that is not one non-empty token (whitespace, control characters, more than 120 characters) is refused with `AGENT_MODEL_INVALID` (422), on the command line and on the board API alike. The board keeps no list of models: a model the harness does not know is the harness's refusal to report.
  - `vibeflow agents chat` and `vibeflow agents run` start the harness with `--model <value>` when the agent has a model; an agent without one starts exactly as before.

- 8a5a21c: The local board can now hold agents, and its front door is a decision.

  A board's agents used to be an inference — whichever sockets happened to be connected, whichever name a chat resolved to. They are now entries in `.vibeflow/agents.json`, listed and edited in the board's Team panel.

  - `vibeflow agents list` shows every agent, who is live right now, and the front door.
  - `vibeflow agents add --name <name> [--role orchestrator] [--notify off]` registers one. Names are identifiers, so a second "Ana" — in any casing or spacing — is refused with the reason instead of quietly splitting your routing.
  - `vibeflow agents promote <name>` moves the front door, demoting the current orchestrator in the same write: never two, never none.
  - `vibeflow agents remove <name>` takes an agent out and returns its tickets to the pool. An agent that is streaming is refused — stop it first.
  - `vibeflow agents front [<name> | --clear]` sets or shows the front-door seed the registry later replaces.

  Presence is never stored: a row with no socket reads offline, and there is no last-seen that outlives a crash.

- b825b57: `vibeflow agents run` — the attach you start once and forget.

  `vibeflow agents chat` is a conversation command: an envelope, notes on stderr and a flag for every decision. `agents run` is the one you leave in a terminal tab:

  ```sh
  vibeflow agents run --name Ana
  # Ana · local board · view-only (stream.input off) · pid 41233 · registered (worker) · Ctrl-C to stop
  ```

  It presents `Ana` on the board (registering the row the first time), holds the same agent socket `agents chat` opens, prints **one** line of state, and on Ctrl-C or `SIGTERM` exits **0** with nothing left behind: the socket closes, the board lists the agent as offline, and this project's attach lock is released, so the next start is accepted immediately.

  It is not a daemon and it spawns no harness — your shell is the supervisor. `--quiet` prints nothing and `--json` carries the same sentence in one document. Typing into the session is opt-in per project (`stream.input`, default off) and the line says so; the project's `stream: false` opt-out is still refused by name. One agent per project: a second `agents run` refuses naming the one already attached, and `--force` attaches anyway without taking the first agent's claim.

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

- 01a76b1: `--board` on the agents commands is a project pointer, not a global selector.

  A `--board` that picks a board out of thin air is a silent-wrong-board bug wearing a flag, so `vibeflow agents list` and `vibeflow agents run` resolve their board **from the project** and the flag can only confirm that or re-root the command:

  ```sh
  # this project's own board — printed, so "which board" is never a guess
  $ vibeflow agents list
  Board: board-aaa (this project's pointer)

  # a directory is a pointer to a PROJECT: the whole command moves (like git -C)
  $ vibeflow agents list --board ../beta
  Board: board-bbb (the project at ../beta)

  # a board id naming a DIFFERENT board is refused, never adopted
  $ vibeflow agents list --board board-bbb
  ✗ --board board-bbb names a different board than this project is linked to
    (board-aaa) — refusing instead of switching boards silently.
  ```

  Refusals are named for the fix:

  - `BOARD_POINTER_MISMATCH` — the id disagrees with this project's pointer; both ids are printed and the fix is running it in the right project (or `vibeflow login`).
  - `NOT_CONNECTED` — this project has no pointer, so an id cannot be confirmed against anything. The fix is the act that creates the link, not another flag.
  - `BOARD_POINTER_NOT_A_PROJECT` — a path spelling that is not a vibeflow project.

  Nothing is cached and nothing is written: the project link stays the only record of which board a directory belongs to. `--json` carries `board: { id, projectDir, source }` so a script sees the same answer.

- 007688d: Images pasted into a chat now reach the agent.

  The image bytes travel with the message, once: up to three images per message (`png`, `jpeg` or `webp`, about 1 MB each) through the connection the board already has — no upload store, no signed URL, no second fetch that can fail. The board enforces the caps, keeps the bytes out of the transcript replay, hands them to the harness, and the agent receives the image itself, so you can show a screenshot instead of describing it.

- 812a617: Agent chat messages show sent / delivered / read ticks.

  A line you send in an agent chat now carries WhatsApp-style delivery ticks on your message: one tick = sent (the board accepted the line), two ticks = delivered (the agent's harness took it), two accent-blue ticks = read (the harness has seen it). Hovering the message reveals the status word, and the tick carries the status for screen readers.

  Status is never guessed by the page. The board writes `sent` when it stores your line and `delivered` / `read` only when the harness acknowledges it; a harness that does not acknowledge leaves the line at one tick. Receipts are part of the chat history, so reconnecting or reloading shows the same ticks.

- 01007d9: `claim_next_task` now honours assignment. Your own tickets come first, then the unassigned pool, and a ticket assigned to a different agent is refused with `ASSIGNED_TO_OTHER`, which names the holder and counts their todo tickets — so "nothing to claim" can never be mistaken for an empty board. Take it anyway with `override: true` (MCP) or `vibeflow tasks --next --override` (CLI), only when that agent is gone and the work must move.

  The claiming identity is the agent's board name, read from `VIBEFLOW_ACTOR`. Without an identity only unassigned tickets are claimable, and the refusal says to set it. Names are compared case-insensitively, so `VIBEFLOW_ACTOR=bo` claims the ticket delegated to `Bo`.

- 7666755: **A muted agent's follower is now actually muted**, and `list_agents` answers on a linked board.

  `vibeflow notifications --follow` now says which agent it is reading for — `$VIBEFLOW_ACTOR`, the same identity `claim_next_task` and `tasks --mine` use — so a muted agent's follower is refused with `NOTIFY_DISABLED` and a line naming the agent and the change that ends the mute; the follower keeps retrying every 60 seconds instead of looping. With no identity set, nothing is sent and the read stays anonymous. A local board enforces the same rule from `.vibeflow/agents.json`.

  `list_agents` now reads the project's own board — the linked board when the project is linked, the local file otherwise — and returns the same rows, the same computed `live` and the same `frontDoor`. An offline agent is still listed with `live: false`: presence never filters the roster. `delegate_task` validates its target against that same roster before it writes, so a name from a stale local list no longer assigns a ticket to nobody; a board that cannot be read is a refusal, never an empty roster.

- 01c3368: Harness version on the agent row, so drift is visible.

  A row already said which harness an agent runs, never which version, so an agent on an old harness failed in ways nobody could see from the board. `agents run` now records the harness version on the row at registration and refreshes it on every later attach, and `agents list` prints it:

  ```sh
  vibeflow agents list
  #   ○ Ada  · pi 1.5.0  · notifications off
  #   ○ Bo   · pi unknown  · notifications off
  ```

  Three rules:

  - **It is a row fact, never presence.** `live` is still computed at read time and stored nowhere; a stale version never means "this agent is gone".
  - **Unknown is an answer.** No `pi` on `PATH`, a probe that times out, a `--version` that prints nothing recognisable: the row stores `null` and every surface renders `unknown`. Never a fabricated number, never "up to date".
  - **Drift is a warning, not a lock.** When the row's version differs from the harness on this machine, `agents list` appends `· drift: this machine runs pi 1.5.1`. A row is still listed, still usable, still attachable.

- d7944f1: `list_tasks` and `vibeflow tasks` can now filter by who a ticket is ASSIGNED to, and `user` says what it actually does.

  The board has two people-shaped fields and the tooling described them as one: `author` is who created the ticket, `agent` is who the ticket is delegated to. `user` has always filtered the author, but `list_tasks` called it an "assignee match" — so an agent that asked "what is assigned to Ana" got the tickets Ana _wrote_, which is a different set and silently so.

  - `vibeflow tasks --assignee <name>` / `list_tasks {assignee}` filters the ticket's `agent` field, normalised like the agent registry (trimmed, inner whitespace collapsed, lowercased), so `' Ada '` and `ada` are one agent on both sides.
  - `vibeflow tasks --mine` / `list_tasks {mine}` is shorthand for `assignee = $VIBEFLOW_ACTOR` — your board identity, the same one `tasks --next` claims with. With `VIBEFLOW_ACTOR` unset it is refused (`MINE_REQUIRES_ACTOR`) instead of answering with the whole board, which a caller could not tell apart from "all of this is mine".
  - `user` keeps filtering the author, unchanged on purpose. Only the description was wrong, and it now says "author".

- 2edabaa: The local board gets the Team panel — and a local team of one orchestrator + one worker.

  The panel already existed on a linked board; a local board only had the roster popover. The local board now renders the same shared Team panel from a new header **Team** button: agents, presence, harness, notify, model, notification filter, chat, promote and remove — the same acts in the same panel.

  **The local cap: `LOCAL_TEAM_FULL`.** A local board runs one orchestrator + one worker. A third agent is refused by the board itself with `LOCAL_TEAM_FULL` (409); the message names the cap and the way out — remove a row, or run a bigger team on a linked board.

  **Existing teams are grandfathered.** The cap refuses a NEW addition only: a registry that already holds three agents keeps all three, lists all three and refuses a fourth. Nothing is ever deleted or hidden by the cap.

- a21115f: The board's notification filter, applied under the file that overrides it.

  The filter used to live only on the machine: `.vibeflow/notifications-filter.json` and the `--filter-*` flags. A follower on a linked board now also reads what the **board** says for it — the filter stored on the agent's row — and resolves one effective filter from all of them, in this order:

  ```
  --filter-* flag  >  machine file  >  user file  >  board  >  shipped default
  ```

  The machine file **wins over the board** on purpose: "no account, no server" is what the file is for, and a board that beat it would make the file advisory.

  - **A board that says nothing overrides nothing.** An unset board filter never replaces a file and is never read as "no filter at all" — the shipped default still applies underneath.
  - **The order lives in one place**, so the command that REPORTS the filter and the follower that SENDS it cannot disagree.
  - **`vibeflow notifications filter --show` names the layer that won**, and prints the board's value even when a file beat it:

  ```sh
  vibeflow notifications filter --show
  # board (online) for "Ada": type=task.comment, status=in-progress
  # type = task.comment  (board)
  # status = review  (project)
  ```

  The filter's meaning is unchanged — same dimensions, same parameters, same server-side matching. Only where the constraint comes from is new. `--no-filter` / `--filter-reset` bypass every layer including the board; an anonymous read (no `$VIBEFLOW_ACTOR`) asks no board at all.

- ec8cfcd: `tasks --mine`, `tasks --next` / `claim_next_task` and `steer_agent` resolve the board identity from the attach, not only from the environment.

  The defect: `vibeflow agents run --name Ada` registers Ada and writes the project's attach lock, and then in the same project

  ```sh
  vibeflow tasks --mine
  # ✗ Cannot list "mine": VIBEFLOW_ACTOR is not set, so this process has no board identity.
  ```

  The identity was on disk and the CLI refused to read it, so a worker that attached normally could not act as itself without the human also exporting the variable — and `agents run` never said so.

  One resolver, three steps, in this order:

  1. `$VIBEFLOW_ACTOR` when set — the explicit choice still wins, and is still the documented way;
  2. otherwise the **live attach's** own name from this project's lock — only when the lock is trustworthy: the same project, a pid that is ALIVE on this machine, and one name in it. A stale lock (crashed attach, rebooted box) is ignored, never trusted;
  3. otherwise it refuses exactly as before, with the same hint.

  The paths that now succeed say **which source answered** — `identity: env` / `identity: attach` on the `tasks --mine` summary line, an `IDENTITY_SOURCE` notice on a claim (and in `--json` `notices`), and an `identity` field on `steer_agent`'s answer — so a wrong identity is traceable instead of mysterious.

  The `pi-<pid>` alias an unnamed attach writes is still NOT a board identity: an alias-only session refuses, exactly as before.

- f2af6b8: Task reads and writes against a linked remote board now say which backend answered.

  The remote success print used to be byte-identical to the local one, so a remote `--add` or `--edit` looked like a local write that had left a task file somewhere. Every remote task read/write now carries one shared backend signal, and nothing changes for local projects:

  - `tasks --json` envelopes for `--add`, `--edit`, `--get` and the listing carry `mode: "online"`, `board: { id, apiUrl }` and `localFile: false`.
  - The success line for a remote `--add` / `--edit` ends with `[online · board o9qu6m9… · no local file]`, `--get` prints the same tag, and the remote listing footer prints it as a one-line banner.
  - Local output — text and JSON — is unchanged, byte for byte. Write semantics are untouched: this is a signal only.

- 0c72efb: Stream a running pi session from the board, with no second process.

  The package now ships a pi extension (`dist/extensions/vibeflow-pi.js`, declared in a `pi.extensions` manifest). When pi starts inside a project with a `.vibeflow/`, the session registers on the board's Watching list and a chat binds to the session you already have — board input goes in through the running session instead of a fresh one, which is what makes this different from `vibeflow agents chat`.

  - Nothing starts until `session_start`, nothing is created in the factory, and no code path throws into pi: an unreachable board, a missing credential or a refused input is reported, never raised.
  - Closing a chat stops the stream and leaves the session alone.
  - Typing from the board is opt-in (`stream.input: "on"`); the default is view-only. `stream: false` (or `VIBEFLOW_PI_EXTENSION=off`) disables attach for a project or a single run.
  - Non-interactive modes (`--mode json`, `--mode print`) never attach.

  Registration is one line in `~/.pi/agent/settings.json`; the README documents the npm and absolute-path forms. Verified against pi 1.5.0.

- cbedbda: The result block is read now, not just taught.

  A worker submitting a ticket has always been asked to end its comment with a fenced `{done, changed[], blocked, verify}` block. Nothing parsed it, so "required" was a sentence in a skill and the review step had nothing to check a claim against.

  - **`tasks --edit --set-status review` parses the block** in `--comment` and, when there is none, prints a warning naming exactly what is missing (or which field is broken) plus the required shape. It **does not block**: a human typing a comment is not submitting machine work and must not be stopped by a format.
  - **`--require-result-block`** is the opt-in gate for callers that do want it (CI, a hook, an agent harness): the same code — `RESULT_BLOCK_MISSING` / `RESULT_BLOCK_MALFORMED` — becomes a refusal, and nothing is written.
  - **Research tasks are exempt** from the strict flag: the `.md` report is the artifact and the review gate already requires it.
  - The last usable block wins (a report may quote the shape before writing its own), an unparseable block naming a block key is MALFORMED rather than MISSING (the worker did write one), and `blocked: ""` is malformed — it says "blocked" and then tells the reader nothing.

- 8a5a21c: Agents now ship with their role instructions.

  Two skills — `vibeflow-orchestrator` and `vibeflow-worker` — travel inside the package so installing `@vibeflow-tools/cli` delivers the pi extension and the role instructions as one unit. `vibeflow setup pi` also copies them into the agent's skill directory, and `--check` names a missing skill instead of printing a version mismatch that is not one.

- 0c72efb: A follower no longer reports work on tasks that are already closed: the default subscription skips events whose task is done or cancelled, so the feed carries only things you can still act on. It is a default, not a rule — `vibeflow notifications filter --set status=…` (or `--no-filter`) overrides it, and `notifications filter` now says when a dimension came from the shipped default.
- e7185f2: `steer_agent` — a correction into a worker's RUNNING turn, and the rule that keeps it honest.

  The tool is live only and stores nothing: there is no message store and no queue, so a target with no live socket is answered with the two board acts that replace a message — `delegate_task` to assign the work, or a ticket/brief edit — and that answer is a success, not an error. Every refusal has a name:

  - `STEER_NOT_DOWNWARD` — resolved from the caller's own registry row via `$VIBEFLOW_ACTOR`, so worker → orchestrator and worker → peer are refused rather than dropped;
  - `STEER_INPUT_DISABLED` — the same `stream.input` permission the human chat path needs, off by default;
  - `STEER_ALREADY_THIS_TURN` — one per turn; a second correction waits instead of piling up;
  - `STEER_TASK_NOT_STATED` — a scope-changing steer must name a ticket the worker already owns, and the caller edits it in the same act — the tool never writes the ticket.

  The steer reaches the agent on the same path human chat input uses, so a harness needs no second code path to be steerable; the transcript shows it as a system frame naming the caller, never as a line the human typed.

  Also fixed on the way: `.vibeflow/config.json`'s `stream` field is now typed as the two shapes it actually has (`boolean` or `{ extension, input }`), and `agents chat --stream/--no-stream` no longer collapses the object shape to a boolean — which would have silently wiped the project's `input` permission.

- c4135b5: `tasks --add --decompose` creates a child that keeps the workflow's promise — or refuses by name.

  A decomposed child is a child of the epic, assigned, `todo`, and carries an outcome, its constraints, its acceptance and the evidence shape expected back. That was prose only: nothing created the child or guaranteed the rest.

  Now it is checkable, in the create act:

  - `--decompose` asserts "this is a decomposed child" and the command **refuses, before anything is written**, with one code per missing piece: `DECOMPOSE_NO_PARENT` (no `--parent`), `DECOMPOSE_NO_ASSIGNEE` (no `--assignee`), `DECOMPOSE_UNKNOWN_ASSIGNEE` (a name this board does not have — the refusal lists the roster), `DECOMPOSE_NOT_TODO` (a status other than `todo`; claiming is the assignee's act), `DECOMPOSE_MISSING_SECTIONS` (naming which of `## Outcome` / `## Constraints` / `## Acceptance` / `## Evidence` the body lacks, heading on its own line, the same way `## Brief` is read).
  - `--assignee` with `--add` is the create-time setter, the same double meaning `--type` and `--tag` already carry. An unknown name is refused (`AGENT_NOT_FOUND`) even without `--decompose`, because an assignment to nobody is invisible work. The canonical registry spelling is what gets stored, so `--assignee "  ADA "` and `ada` are one agent on the ticket too.
  - On a linked board, `--add --assignee` (and therefore `--decompose`) is refused with `ASSIGNEE_ONLINE_UNSUPPORTED`: the online create has no assignee field yet, so the honest answer is a refusal rather than a child that lands unassigned while the command reports success.

  The dry-run preview carries the same assignee the write stores, so a preview cannot bless a child the write refuses.

- 1418e00: `vibeflow tasks --aggregate <parent>` — "what came back from the children?" in one read.

  "What is happening?" used to mean opening tickets one by one, and a claim of success was checked against prose. `--aggregate` prints ONE report for a parent — one line per child with its id, status, the board's verdict and the `changed[]` summary from its result block, or `NO RESULT BLOCK YET — <why>` when the child has none (never a blank line). A block whose verdict contradicts the board's badge is printed _as a disagreement_ — that is the case the report exists to surface.

  - **One answer, two renderings.** The report is assembled once and printed twice (text and `--json`), so the two cannot disagree about order.
  - **Read-only, exclusively.** `--aggregate` refuses every write flag (`--edit`, `--set-status`, `--add`, `--commit`, `--delete`, …) _before_ anything is resolved, with `E_USAGE` and "nothing was changed". A report that silently performs the write it is reporting on is worse than no report.
  - **Order is the report's decision, not the store's**: what waits on a human first (`review` → `in-progress` → `todo` → `backlog` → `done`), then id.
  - **Board-only, nothing stored.** The parent resolves through the same one-id rule as `--get` (exact, unique prefix, ambiguous prefix refused naming the candidates). No queue, no state file — the board stays the state.

- 893ac43: The Team panel shows a live, honest per-agent status: working, available or unavailable.

  The board pings each attached agent over the existing stream socket (about every 10-15 s, jittered) and timestamps each pong; the harness answers `pong`. `working` is derived from stream activity (an active turn or running tool), `available` means attached and answering pings, and `unavailable` means no pong for three intervals (about 36 s) or a closed socket — the registry row stays listed. Attaching also reconciles the registry: an authenticated attach guarantees a Team panel row. `agents list --json` carries the same `status` field as the panel.

- 698665b: The Team panel lists live sessions that have no registry row.

  A pi session attached under an alias (`pi-1479`) registers nothing by design — an alias names this process, a name names an agent — so the roster never had a row for it, and since the header's Watching badge was deleted there was nowhere a human could see it or open its chat. The Team panel now has a **Live sessions** section for exactly those sockets: the name, the harness/pid when the board reports them, an explicit _unregistered session_ label, and the same chat entry a row offers.

  Two lists, one entry per name: an agent that HAS a row is still shown once, as a row, and the section disappears when every live socket has a row. Nothing is written — presence stays computed at read time — and a closed panel reads no roster at all.

- beca4e3: The Team panel shows and edits each agent's model.

  Every agent row now carries its harness model override, or the word `default` when the agent uses the harness default, and clicking it opens a small inline editor with Set and Clear. A blank or unusable value is refused with `AGENT_MODEL_INVALID` and leaves the row's model untouched; clearing sends `null` and returns the agent to the harness default. The same value is readable from the agents API and CLI, and the agent's next chat spawn uses it.

- ca2b456: Edit an agent's notification filter from its Team panel row.

  The row now shows the agent's stored filter as a chip, and opens a small inline editor that sets or clears one dimension at a time (`dim=value[,value]`, `dim=` clears). After every write the editor shows the board's own read-back — the chip and the `stored:` line are what the agent will get — and a one-line hint says that CLI flags and filter files override the row.

  Writing a filter never replaces the row's model or notify toggle.

### Patch Changes

- 65afdc3: `agents add` explains the refusal it actually made.

  Every refusal used to be followed by the duplicate-name hint — "Names are identifiers: an existing name means a different agent, not a second one" — even when the real problem was that the board already has an orchestrator. The hint now matches the refusal code: a taken name keeps the identifiers line, `ORCHESTRATOR_EXISTS` points at `vibeflow agents promote <name>` (which demotes the current orchestrator and promotes its successor in the same write), and a code with no specific hint gets one plain line instead of somebody else's. `--json` carries the same per-code text in `error.suggestion`.

- a8bba5f: `vibeflow agents --help` describes the registry, not the old Watching roster.

  The line was written before agents became board rows and still opened with "Agent-facing helpers for the board's Watching roster". It now names what the command is: the board's agent registry — add, remove, promote, list — plus the helpers an agent's own session runs: `chat`, `run`, `status`.

- b7c1dff: `vibeflow agents list` now reads a linked board's roster instead of answering "No agents registered on this board" while the board has a team.

  In a project linked to a board the output carries the `[online · …]` tag, and the JSON adds `source: "online"`, `mode`, `board` and `localFile: false`. Local boards are unchanged.

- 1a91e07: `agents add` now picks the `notify` default by role.

  A new worker is created muted and a new orchestrator is woken; an explicit `--notify on|off` still wins in both directions. Previously the command muted nothing locally, so a locally added worker was woken for every event while the same agent created on the board was muted. `vibeflow agents add --help` no longer advertises a flat "(default on)" that contradicts what a worker gets.

- d853e39: `agents remove` refuses to delete a streaming agent again.

  The check used to ask only the process running the command, so it always saw zero live sockets: the "stop it first" refusal never fired and a streaming agent could be removed while its harness kept writing to a row that no longer existed.

  Presence is now asked of the board — the board process itself, or the board's own agent roster — and the rule is that **"I cannot tell" is never "not streaming"**. When no board answers, the removal is refused with the origin it tried and both ways out: start the board (`vibeflow serve`), or `--force` to remove anyway (which reports `forcedWithoutPresence` in `--json`). A forced removal still refuses an agent the board reports as live — `--force` is for unknown presence, not for streaming.

  `agents list` asks the same question, so its live column is correct outside the board process too (a read degrades to "nobody live" when no board answers; the destructive act does not).

- 8a42fb6: The local board's agent API now answers the same contract as a linked board: one field set, one status per refusal, one row order.

  - **A blank name is a validation refusal, not a conflict.** `{"name":"   "}` used to answer `409 AGENT_NAME_TAKEN` — a status that says someone else has it, for a request that collided with nothing. It now answers `422 AGENT_NAME_INVALID`, and `409 AGENT_NAME_TAKEN` is left to real collisions. The status for every refusal code is decided in one place, so no route can pick its own, and `vibeflow agents add` / `agents run` report the same code with a hint that names the actual fix.
  - **Row order is fixed: front door first, then name.** The Team panel used to reorder the same board depending on where it ran — alphabetical on a local board, by insertion on a linked one. The orchestrator now leads (it is the board's front door, a routing decision rather than a row like the others), then every other agent by name, case-insensitively.
  - **One field set for list, create and update.** `notificationFilter` used to be present on `GET` and absent on `POST` for the same agent; every response is now built by one builder.
  - The published API contract and examples were regenerated to match, and the `create-worker` example no longer claims a created worker is woken — a worker is created muted by role.

- 4ba8659: `vibeflow auth logout` now works from a subdirectory of a linked project.

  Every other command walks up like git and finds the enclosing project's board link; `auth logout` read only the current directory, saw no link, answered "This project is not linked to a board — nothing to log out", and cleared nothing. It now resolves the same enclosing project: a plain logout removes the credential for that project's host, and `--unlink` removes the project's board link (both print which project was resolved when it differs from the working directory).

- 0b206d1: The chat composer's paperclip now opens an image file picker.

  Clicking the paperclip left of the chat input used to do nothing: it was a decorative element while only clipboard paste could attach an image. It is now a real **Attach images** button that opens a file picker; the chosen files join the same preview strip and send payload as pasted images, the picker resets so the same file can be chosen again, and paste keeps working. The control stays locked with the composer when chat is view-only or closed.

- 1e65a78: The board chat now has a thinking pulse, docks on the right, and scrolls a long transcript.

  - While the model reasons, the chat shows an animated "thinking" indicator again; it ends as soon as text or a tool call follows.
  - The chat panel docks on the right edge of the board inside the board row. Its height is bounded by that row and the transcript list scrolls vertically instead of the panel growing past the viewport and being cut off. Opening a chat dismisses the floating Team roster so it cannot cover the dock.

- d65479c: The board chat dock no longer hides behind overlay panels, and switching agents ends the previous chat.

  - With a chat docked open on the right, the task detail and activity panels now sit to the left of the dock instead of covering it.
  - Opening another agent's chat while one is already open closes the previous chat first, so its session ends instead of staying alive behind the new one.

- 08f058b: A message typed into a streaming agent panel joins the turn in progress.

  The input used to be queued behind the current turn, which made the panel look like it had ignored you, and the idle guess it relied on could be wrong at exactly the wrong moment. A line typed while the agent is working is now steered into the running turn instead; when the agent is idle it starts the next turn as usual.

- efe3262: Chat messages typed while an agent is working are no longer dropped, and refusals are visible.

  If the agent's harness was busy, a line typed into its chat could be silently discarded. Every prompt is now delivered with "steer" semantics — ignored when the agent is idle, injected into the running turn when it is busy — and `delivered` is only shown after the harness accepts it. A refused prompt, or a line arriving before the chat session exists, appears in the transcript as a system notice naming the failure and never advances the delivery receipt. Lines queued while the agent is briefly disconnected are refused visibly instead of being dropped on reconnect.

- 67c4f72: The copy-id pill works in the detail panel again, and a refused copy says so.

  The pill shared the card-action styling, whose resting state is hidden until a task card is hovered — but the detail panel's ID tile has no task card above it, so the pill was painted and dead to every click. It now uses the same always-visible variant the other out-of-card controls use, so the look stays consistent and the button is pressable.

  Second half, same defect: copying used to report success even when the clipboard refused, so the pill painted a green "copied" check over an empty clipboard. A failed copy now keeps the copy glyph in a danger tint, sets `data-copy-failed="true"`, and its name and tooltip say the copy failed and quote the id so you can copy it by hand.

- f387abf: The shipped `vibeflow-worker` skill now says what actually happens when a result block carries `blocked: ""` — the submit lands and the block is what is refused — and `vibeflow tasks --aggregate` counts that child as having no block.

  The `vibeflow agents` documentation also covers the newer commands (`run`, `chat`, `brief`, `status`, `--board`, `--worktree`, the local one-orchestrator-plus-one-worker cap) and the `vibeflow notifications --filter-*` flags.

- 9c12dc9: The header chat badge now matches the other header buttons, and every enabled button shows a pointer cursor.

  - The front-door chat badge renders with the same ghost button styling as the Team and Members buttons, so it sits in the header row as a peer instead of a differently-shaped control.
  - Every enabled `button` (and `[role="button"]`) now shows `cursor: pointer` on the board and the overlay; disabled controls keep a non-pointer cursor.

- c4adb01: The header's Watching badge is removed — the Team panel is the roster.

  The badge ("Watching N", with a popover listing every follower) was built when the roster lived nowhere else. The board now has a **Team** button in the same header that opens the Team panel: the agents, their presence, harness, notify state, plus add / promote / remove / chat. Keeping both meant two answers to one question in one header, so the thinner one is gone: no badge, no popover, and no subscribers poll from the header.

  What that changes for a board with **no chosen front door**: the header shows no agent chip at all instead of falling back to the Watching list. The roster is one click away in the Team panel on every board, and the header never invents an agent to fill the slot.

  Two smaller consequences:

  - A chat target is a **board agent**, so a raw feed follower with no registry row (`notifications --follow`, or a pi session attaching under a per-process alias) is no longer clickable anywhere in the UI. `vibeflow agents add --name <name>` (or attaching under `VIBEFLOW_ACTOR=<name>`) is what makes such a session a chat target.
  - The free-text `vibeflow agents status` line was only ever painted by that popover. The write still works; nothing on the board renders it.

- fcb5a13: The legacy global-token notice no longer leaks onto stdout.

  A machine still holding the retired `~/.vibeflow/token` got one prose line — `Legacy global token is ignored — run \`vibeflow login\` in this project to link it.`— prefixed to **every** invocation,`--json`runs included.`--json`promises stdout is empty or exactly one JSON document, so every consumer had to hunt for the first`{` before parsing; the MCP stdio transport was worse, since its stdout carries JSON-RPC frames and a prose line is protocol corruption.

  The notice is a diagnostic about this process's credential resolution, not part of the answer, so it goes to **stderr** in every mode. `vibeflow tasks --json 2>/dev/null | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8"))'` now succeeds, while `2>&1 >/dev/null` still shows the notice.

- 14797c0: A project that carries its own `.vibeflow` store is its own board.

  The enclosing-project lookup for a board link now stops at that boundary, so a local demo board nested inside a linked repository stays local instead of reading the enclosing project's board.

- 1335c5f: A notification follower reports a broken feed instead of dying in a loop.

  `vibeflow notifications --follow` exited on a terminal board failure (a 403 from a mis-pointed install, an expired credential), and the pi extension restarts a follower that exits — so one stale credential became an endless "stopped (exit 1) — restarting" stream in the footer. A follower now stays up, says what failed once, and retries every minute; the same process recovers as soon as the cause is fixed. The extension also reports the follower's stderr reason, waits for a child to survive fifteen seconds before resetting its restart ladder (a notice line printed just before a crash used to reset it every second), and installs for the nearest enclosing project instead of whatever directory `setup pi` happened to run in.

- 778b14f: A second machine can no longer take over a live agent by reconnecting.

  A second registration under a name that was already live silently _replaced_ the first: the first machine kept thinking it was attached while every click and steer went to the second, and the loser was never told.

  The second registration is now **refused** with `AGENT_ALREADY_LIVE` (409). The refusal names the agent that is live and where it streams from (the harness and pid the holder reported), and the **first socket keeps the row**. The name is freed by a closed socket or an expired heartbeat, never by a rival. `agents run` now exits cleanly with the board's own refusal (code, message and hint) instead of reporting `STREAM_ATTACH_FAILED` and asking whether the board is running — it had just answered.

  Re-registering after a restart also refreshes the row's `pid`, so the refusal names the process that can actually be stopped.

- 83c2f81: The pi extension names its board, so an account with several boards works again.

  Every request from the pi extension now carries the project's board, so a multi-board account no longer gets a scope refusal and a board registers the agent on the board the project pins instead of an arbitrary membership. A project on a local board sends neither, and its traffic is unchanged.

- 14607c0: The duplicate floating chat launcher is removed from the board.

  The fixed bottom-right agent pill (the floating intercom) is gone from the board. The header chat badge is now the single front-door chat entry.

- 9798a36: The Team panel is minimal, and the header's front-door chip is a chat badge.

  - The Team panel lists agents as compact single-line rows in a narrow panel: presence, name, role, and small icon actions (chat, notify, promote, remove), with harness detail moved to tooltips and the long explanation reduced to one line.
  - The header's front-door chip is now the chat badge style (chat glyph and the agent's name, no presence dot) and is shown only while the orchestrator is connected; an offline or seed-only front door renders nothing.

- fb7a56d: The shipped role skills now teach the model we actually built.

  The rule is the same in both: the **ticket is the persistent artifact** — work definition, plan, evidence, result — and it is what the human reads. Agent-to-agent coordination is a tool call, not a conversation: work moves by `delegate_task` (a handoff is a ticket), corrections are live `steer_agent` (downward only, and if the worker is not streaming you assign or update the ticket instead of queuing a message), and a blocked worker moves its ticket to `blocked` with the question as the reason. Both skills previously documented a messaging tool that no longer exists, and a worker loop that did not claim its own assigned ticket first.

- 7c44929: Messages typed into a streaming agent panel are delivered while the agent is busy instead of failing.

  The extension's "is the agent idle" pre-check read a value pi only exposes per handler, so it always saw "free" and every line typed mid-turn was sent as if the session were idle — pi refused it, and the refusal surfaced in the session as an extension error. Input is now sent as a follow-up when the agent is processing (and retried the same way if a turn starts in between), so typing during a long tool run lands after the current work instead of erroring.

- 81ad792: The stream panel now separates thinking from the reply. The extension reads each chunk's stream type, so reasoning arrives as an animated "thinking" status instead of being streamed as the answer — and the settled message carries only the actual reply text. Consecutive output chunks render as one flowing block of text instead of a line per chunk, and a final message that repeats what you already read is not shown twice.
- 5a5f270: `tasks` no longer tells remote-board users to run the local-only `--normalize` for rows it cannot repair.

  Remote task rows always carry `links: []` when a task has no links, and the CLI's record projection turned that empty array into an in-memory repair — so every remote listing printed a recurring "repaired in memory (disk unchanged)" notice naming row ids that local `tasks --normalize` could never touch. The projection now omits empty `links`, and compatibility repairs on remote rows are silent; genuine quarantine still warns.

  When advice is shown it is board- and id-accurate: the repaired notice still appears for local drift and names exactly the ids `--normalize` can fix, while a remote quarantine notice says the record lives on the remote board and no longer points at the local normalize command.

- 99de79f: The header's Team count is right on the first paint: the roster is read once on mount even while the team panel is closed, and only the gentle 5 s refresh stays gated on the panel being open (the idle board still makes no further requests).
- 09a66a8: The Team panel no longer offers an add-agent form, and a press outside the panel dismisses it.

  - The name input and Add button duplicated the CLI write path: agents are created with `vibeflow agents add --name <name>`, so the browser form was removed while the CLI door stayed. The empty state still shows the copyable `vibeflow agents add --name <name>` command — now the panel's only discovery path to adding an agent. Promote, remove, the notify toggle, the per-row model editor, chat and refusal display are unchanged.
  - A press anywhere outside the Team panel dismisses it (inside presses — a row control, an inline editor — never do; the header Team toggle still closes it without its own mousedown reopening it).

- d839506: The Team panel reads and refreshes the agent roster only while the panel is open. A closed panel makes zero requests, so an idle board stays silent instead of polling the agents endpoint every 5 s; statuses still flip live while the panel is open.
- ebc6107: Finished tool calls in an agent chat now show as finished.

  Each tool execution arrives as two events — start and end — and the transcript drew them as two rows, leaving a forever-running row behind every completed call. The chat now pairs an end event (`ok` / `error`) with its start (`running`) into ONE call, so a completed tool shows as done, the grouped run's count is the real number of calls, and the pulse stops when the call settles. An end event whose start was trimmed from the replay window still renders as a settled call.

- 3d80884: The published API spec now documents the notification feed's query parameters.

  `GET /api/v0/notifications` accepted `since`, `limit`, `wait` (long-poll) and the subscription filters, but the emitted OpenAPI operation declared `"parameters": []` — a client generated from the spec could not poll incrementally, could not long-poll, and could not filter.

  The generated spec now declares them all: `since` (string, date-time), `limit` and `wait` (integer, with the documented default, clamp and long-poll semantics), and the seven subscription dimensions (`taskId`, `type`, `status`, `agent`, `actor`, `taskType`, `mention`) as repeatable string sets — repeats are OR within a dimension, AND across them, and a `!` prefix excludes.

## 0.29.0

### Minor Changes

- 455620b: Agent chat is now on by default: `vibeflow agents chat` attaches without a flag, and `--no-stream` opts this project out (remembered in `.vibeflow/config.json`), with `--stream` to re-enable. Nothing starts on its own — the command still has to be run, and a chat still only begins when a human clicks the agent.
- d5d5c59: An agent no longer gets its own operations handed back to it — without any configuration.

  Until now the echo filter only worked if you exported `$VIBEFLOW_ACTOR`: with it unset (the default) every write was stamped `actor: agent` with no identity, so `vibeflow notifications --follow` delivered the agent's own edits to the agent. Observed in practice: nine notifications after one batch of ticket updates.

  The identity is now derived from the **ancestor pi session process** (`pi-<pid>`), because that is the one fact the writer and its follower already share: a CLI write and its follower descend from the same pi, a peer agent from a different one, and a user's own terminal from none at all. So:

  - your own operations are no longer delivered to you;
  - every other agent's and every user's still are;
  - `$VIBEFLOW_ACTOR` still wins when set (explicit intent is never overridden);
  - with no pi ancestor and no variable there is no identity at all, and nothing is suppressed — a wrong guess degrades to noise, never to silence.

  The match is on the harness process itself (executable `pi`, or `node` running `pi-coding-agent`), not on any command line that happens to mention it — that looseness had two processes in one session deriving different ids.

- 07fcd55: **`vibeflow setup` — install the CLI's agent integration.**

  ```bash
  vibeflow setup                       # id | detected | installed | version | support
  vibeflow setup pi [--project] [--force] [--check] [--dry-run] [--json]
  vibeflow setup claude|codex [--check] [--json]
  ```

  - `setup pi` writes a self-contained pi extension to
    `~/.pi/agent/extensions/vibeflow-notifications.js` (`--project` installs into
    `.pi/extensions/` instead) and follows **the project it was installed for**
    (passed as the child's `cwd`; `VIBEFLOW_NOTIFY_PROJECT` overrides it), so a
    session started in a parent directory with its own `.vibeflow` no longer
    follows that unrelated local store. It follows `vibeflow notifications --follow
--json` — the backend resolves exactly as it does in the terminal (online for
    a linked project, local otherwise; forcing `--local` made it silent in every
    online project) — and injects one line per task event —
    `task <taskId> <type> (<changed>)` — so an agent notices work that landed
    while it was busy and fetches the detail itself with `vibeflow tasks --get
<id>`. `/vibeflow-status` reports the connection, the last event, and the
    events seen this session; `run /reload in pi` picks up a fresh install.
  - The feed is **switchable without editing any file**: `/vibeflow-off` stops it
    for the session, `/vibeflow-on` resumes, and `VIBEFLOW_NOTIFY=0` in pi's
    environment keeps it off from the start. `vibeflow setup pi --uninstall`
    removes the integration (idempotent; a missing file is not an error).
  - Every installed file carries a `// vibeflow-cli: <version>` first line, so
    `setup pi --check` answers "is this extension from the CLI I am running?"
    and exits non-zero when it is missing or stale. `--json` reports the same
    answer as one object (`installed`, `version`, `drift`, `path`, `actions`).
  - `claude` and `codex` are listed and detected but reported as planned: they
    answer `ok: true` and write nothing, pointing at the integration that works
    for any agent today — `vibeflow notifications --follow --exec '<command>'`.

- 939cd35: An agent can now tell the board what it is doing — one free-text status line in the Watching popover, with no new event type and nothing persisted.

  `vibeflow agents status "<text>"` posts the report onto the subscriber identity the follower already registers (`status: { text, at }`, text truncated to 140 chars, never rejected); `vibeflow agents status --clear` removes it. The status lives on the same in-memory row as the follower: a heartbeat that omits it preserves it (unlike `activity`/`current`, which still clear on absence), the explicit `null` clears it, and it dies with the row at the 90 s heartbeat TTL — a status can never outlive the process it describes. With no live follower the command refuses with `E_USAGE` (exit 2) and posts nothing; the route answers `409 NO_LIVE_AGENT` if the row expired in between. The one-shot update never refreshes `lastSeenAt`, so it cannot resurrect a dead follower's row.

- afc02ad: Click an agent in the Watching popover to open a live 1-1 chat with it, beside the board. The panel shows what the agent is doing as it happens, carries your typed input to the running session, and closes the session when you close the panel — there is no history to browse, no transcript stored, and nothing is asked of the agent until you click.
- 12b7d88: The local board now serves the agent streaming-chat endpoints: `/api/stream/agent` for a harness, `/api/stream/chats/:chatId` for a viewer, and `POST /api/stream/agents/:agentId/chats` for the click. A chat is created only when a human opens one, `seq` is assigned by the server so a reconnecting viewer resumes without a gap, and closing the last viewer ends the session. Nothing is persisted and nothing touches the notification feed.
- 1e1a6a6: Attaching an agent chat now also puts that agent in the board's Watching roster, so one command is enough: `vibeflow agents chat` makes the agent appear and makes it clickable. The roster entry is refreshed with the same heartbeat as the stream and never blocks a chat if the board refuses it.
- 98a24a7: `vibeflow agents chat --stream` attaches your terminal to the board as a streaming agent. Nothing runs until a human clicks the agent in the Watching popover: each click starts a fresh pi session, the board sees its output as it happens, what a board member types reaches that session, and closing the chat ends it. `--input off` declares a view-only agent that refuses typed input.
- 76e7cff: **The board's API answers every error in one documented shape: `{ error, code, details? }`.**

  A refusal used to put its machine code in the field a person reads (`error`), hide the readable sentence in a second field (`message`), and scatter format hints across `expectedFormat`/`example`. A script therefore had to know which endpoint it was calling before it could tell a user what went wrong — and the same refusal was spelled differently on each one.

  Now every error response reads the same way:

  - `error` — the sentence to show a person;
  - `code` — the machine token a script branches on, e.g. `INVALID_SINCE`, `NOT_FOUND`, `FORBIDDEN`;
  - `details` — structured hints (`expectedFormat`, `example`, the offending field) when there are any.

  Status codes and success responses are unchanged, and a client that only ever showed the human message keeps working untouched — it reads `error` exactly as before. Nothing was lost in the move: the format hints the notification feed publishes simply moved into `details`.

  ```json
  {
    "error": "`wait` must be a whole number of milliseconds — e.g. wait=20000. Omit it to poll instead of waiting.",
    "code": "INVALID_WAIT",
    "details": {
      "expectedFormat": "<milliseconds, digits only>",
      "example": "wait=20000"
    }
  }
  ```

- 64b9a29: Batched `vibeflow pull`: the export fetch now asks for a bounded window
  (`?limit=100&maxBytes=512KiB`, continued with `after=<cursor>`) and stitches
  the server's `nextCursor` batches into one journaled merge, so a large board
  no longer has to fit one ever-growing archive response inside two independent
  timeouts — pi's per-request timeout and the edge's origin-wait. Each batch is
  small by the decision constants (task window + byte budget, math in the pull
  transport module), a mid-pull failure rolls EVERY applied batch back from one
  session journal (pre-pull bytes per path, first touch wins) so a failed pull
  leaves the store byte-identical, and a re-run completes idempotently. An old
  server that ignores the params still answers the full archive in one request
  — detected by the missing batch headers and treated as a single batch. When
  the MCP client sends a progress token, the pull tool now emits
  `notifications/progress` at batch boundaries and as bytes stream in (throttled
  otherwise), which resets the client's per-request timeout during long
  downloads; a reset mid-body is returned as a retryable failure, never thrown.
- d21f097: **Claim leases with a fencing token.** A status change to `in-progress` now
  writes `{ holder, token, expiresAt }` in the same locked write as the status,
  so two agents that both start before either writes can no longer both claim the
  same task:

  - TTL is 90 s (three follower heartbeats); a live agent renews every 30 s and
    pushes the expiry out again. A killed agent holds nothing past the TTL.
  - An expired lease re-admits the task to the next claimant with a **new, higher
    token**. A write or renewal carrying an older token is **refused**, which is
    what stops a partitioned holder from taking the task back after a peer
    legitimately took over.
  - The loser is told who has it and until when: `LEASE_HELD` / `LEASE_STALE`
    with `{ holder, token, expiresAt }`, exit code 5.
  - `vibeflow tasks --edit <id> --lease-token <n>` renews the lease you hold.
  - Lease state lives in `.vibeflow/leases/<taskId>.json` (sidecar, never on the
    task record), so it never reaches a pushed or shared record.

- 3ce35bd: **Local notification feed.** Every local task mutation now appends one event to
  `.vibeflow/notifications.jsonl` (gitignored, capped at 500, best-effort — a
  notification never fails the write it describes), and the board serves it:

  - `GET /api/notifications?since=<iso>&limit=<n>` → `{ notifications, nextTs,
earliestTs, gap, truncated, count }`.
  - `since` is an **inclusive** ISO timestamp: at-least-once delivery, so the
    boundary event may repeat but can never disappear. Pass the previous
    response's `nextTs` as the next `since`.
  - Events are deliberately minimal — `{ id, ts, type, taskId, actor, changed?,
to? }` — so a consumer fetches details from `vibeflow tasks --get <id>`
    instead of receiving the whole record.
  - Emitted from one seam per surface: the CLI's tool wrapper (`tasks --add`,
    `--edit`, `--next`), the MCP dispatch every MCP transport shares, and the
    board's own task-scoped broadcasts (`actor: "board"`).
  - Bookkeeping-only writes are **not events**: a patch that only touches
    `updatedAt`/`sortKey`/`rev` produces nothing (a comment-only edit still
    reports `task.comment`), and those keys are stripped from `changed` when a
    real field changes with them. Both backends enforce the same list.
  - `VIBEFLOW_EVENTS=0` disables the feature (tests set it so no file is created).

  **Read it from the CLI or from an agent.**

  ```bash
  vibeflow notifications [--since <iso>] [--limit <n>] [--json] [--local|--online]
  vibeflow notifications --follow [--json] [--exec '<command>']
  ```

  - `--local` reads the project's own log; `--online` reads the linked board's
    `GET /api/v0/notifications` over the same timestamp contract. Neither flag:
    online when the project is linked, local otherwise.
  - Human output is one line per event plus a `nextTs:` line (the token for the
    next call); `--json` is the raw envelope and nothing else.
  - `--follow` polls every 2 s from the last `nextTs`, printing new events as
    they arrive; with `--exec`, each event is written to the command's stdin as
    one NDJSON line, so any agent or script can subscribe without a client SDK.
  - MCP clients get the same feed as `get_notifications({ since?, limit?,
target? })` — one tool, read-only, with `nextTs` for paging.
  - An unparseable `since` is rejected with the expected format
    (`YYYY-MM-DDTHH:mm:ss.sssZ`), a working example, and the reminder that
    omitting `since` returns the newest events.

- 5101b49: **`list_boards` — discover boards before you address one.** A new read-only
  MCP tool lists every board the credential can see (`id`, `name`, `slug` and
  your `role`) from the account-scoped board listing, so a client can learn a
  `boardId` before passing it to a board-scoped call:

  - **No board scope required.** This is the one listing that answers on a
    multi-board account, exactly where a scoped read answers `422 SCOPE_REQUIRED`.
  - **Membership-scoped.** Only boards you are a member of come back, each with
    your role (owner/admin/member); an empty account is a success with an empty
    list, never an error.
  - **Whole membership, one call.** The listing pages to exhaustion internally.
  - **Fail-closed.** A project with no credential refuses with the login fix as
    its suggestion — never a global credential, never a guessed board.
  - **MCP only.** `list_boards` takes no input; `vibeflow status` keeps printing
    the board this project is bound to.

- bed2906: **Optional `boardId` per call on the task-scoped MCP tools.** `list_tasks`,
  `get_task`, `update_task`, `add_comment`, `claim_next_task` and `attach_file`
  now accept an optional `boardId`:

  - **Present** → every request of THAT call alone is scoped to the named board
    (`X-Vibeflow-Scope: <boardId>`); the scope is per request, so nothing about
    the server contract changes.
  - **Absent** → byte-for-byte today's behaviour: the project's own board, no
    other change anywhere.
  - **Wrong / non-member board** → the server's own membership refusal travels
    back to the caller unchanged — never swallowed, never a client-side guess.
  - **Fail-closed unchanged**: an unscoped write on a multi-board account is
    still refused with `422 SCOPE_REQUIRED`, and no unscoped write ever becomes
    legal.
  - Id-prefix resolution stays board-local by construction: the listing a prefix
    resolves against is always scoped to exactly one board, so ambiguity is
    answered inside that board — there is no cross-board match to guess between.
  - `verify_task` deliberately takes NO `boardId`: the verify engine reads the
    task record and writes its comment through the local store, so it issues no
    board-scoped request and a scope field there would silently do nothing.

  Discover ids first with the read-only `list_boards` tool.

- a4fa84d: Comments can name people and agents with `@handle`. The notification event records who a comment named (never for a comment that names nobody), and `--filter-mention <handle>` — or `mention` in the follower's filter file — narrows the feed to comments that name that handle, so a watching agent can subscribe to its own mentions instead of reading every comment.
- fe7a53c: **Notifications now name the agent that caused a write, and a follower skips its own.**

  - Events carry an optional `agent` — `$VIBEFLOW_ACTOR` on local CLI/MCP writes,
    or `X-Vibeflow-Agent` on hosted writes (the hosted event's `actor` stays the
    credential owner). `vibeflow notifications --follow` suppresses an event only
    when its `agent` is exactly the follower's own explicitly-set
    `$VIBEFLOW_ACTOR`; a peer's write and every event without an identity are
    still delivered. `--json` reads stay complete, `actor` alone is never used for
    filtering, and with no `$VIBEFLOW_ACTOR` self-notifications remain (the
    documented residual — silence must never come from an unknown identity).

  **Board writes reach the feed.** A comment typed into the local board now
  appends a real `task.comment` event (it used to produce only a generic panel
  update, so no follower ever saw it). Status/field edits emit
  `task.update (changed keys)`; file/screenshot writes keep a panel-level
  `task.update`; comment edits/deletes emit nothing by the same rule the hosted
  ring already enforces. The CLI `--comment` path still emits exactly one event.

  **`serve -p <port>` publishes its port.** The bound port is written to
  `.vibeflow/config.json` on startup, so `notifications --follow` finds a board on
  a custom port with no extra flag and the Watching badge no longer shows 0 while
  an agent is watching.

- 4e7a73c: **Notification feed: server-side subscription filters and an honest `filteredCount`.**
  `GET /api/notifications` now narrows the page itself instead of making every
  follower download events it will discard:

  - `?taskId=`, `?type=`, `?status=`, `?agent=` — repeatable across dimensions,
    ANDed, each a single token. A task-scoped read matches every event of that
    task; `status` matches what the event announces (a creation's `to.status`, a
    claim's destination).
  - The answer gains `filteredCount` = events inside the time window the
    subscription dropped, next to `count` (returned) and `truncated` (matched but
    paged out). `count: 0, filteredCount: 7` reads as "7 things you chose not to
    see" — counts, never silence.
  - `nextTs` is the **read cursor**, not "the newest event in the page": it stops
    at the oldest filtered event, so changing the filter later can still reach
    events the cursor never passed. An unfiltered read is unchanged.
  - `nextTs` is therefore pinned while a filter keeps dropping events. If the
    500-event cap evicts the pinned event, the existing `gap` warning reports it.
  - An unknown dimension (a param this board does not read) **widens** — it is
    never a constraint and never an error, so a newer client against an older
    board sees more than it asked for, never less. A well-formed value that names
    something the board never emits narrows to zero, explicitly.
  - An invalid value for a known dimension is `400 INVALID_FILTER` with the same
    envelope shape and actionable example as `INVALID_SINCE`.
  - Filters are per read: the cursor is still just a timestamp, so nothing is
    stored client-side.

- 47f2030: **Notification feed: a follower is woken by an append instead of polling every 2 s.**
  `vibeflow notifications --follow` keeps a connection to the board instead of
  asking it the same question 30 times a minute:

  - `GET /api/notifications?wait=<ms>` **holds** the read open until an event is
    appended or the bound expires — one request per follower per 20 s while the
    board is quiet, with no added delay when something happens.
  - The answer carries a `wait` object saying how it ended: `ready` (answered at
    once — first read, a page already waiting, or a gap to report), `event`
    (released by an append), `timeout` (the bound expired). The follower decides
    its transport from that field alone; timing is never used to guess.
  - A wait that expires answers an **empty page** with `nextTs` unchanged and
    `gap: false`: a quiet interval is not lost data, so it is never reported as
    one. `nextTs` never advances over anything unseen.
  - A held read is only held when the caller already has everything stored, so
    waiting can never delay an event it has not seen.
  - **The 2 s poll remains the fallback.** A board that predates this sends no
    `wait` field; the follower then sleeps and polls exactly as before, and the
    local feed still reads `.vibeflow/notifications.jsonl` directly when no board
    is running.
  - `--follow`'s help text no longer promises a fixed poll interval.

- 026c920: `vibeflow notifications` can now be subscribed: a `.vibeflow/notifications-filter.json` config file plus repeatable `--filter-<dim>` flags (taskId, type, actor, status, taskType — repeats are OR within the dimension) narrow what the follower reads SERVER-SIDE, so filtered events are dropped by the board and reported through `filteredCount`, never filtered client-side after the fact. The loader is strict and loud: a missing file is the silent default, an unreadable or invalid-JSON file warns once and follows unfiltered (never a silent empty feed, never a crash), an invalid value drops that dimension while the rest of the file still applies, and an unknown key is warned and ignored. Flags merge over the file and win per dimension; `--no-filter` (alias `--filter-reset`) bypasses the file entirely. Values serialise as repeated query params (`actor=a&actor=b`) and blank elements are never emitted. On `--follow`, a preview line (`filters: type=task.comment · 3 events in window, 1 delivered, 2 filtered`) prints at startup and reprints whenever the numbers change, straight from the server's `filteredCount`; a board that answers 400 to the filter gets one warning and the follower continues unfiltered instead of dying. The direct local file read resolves `taskType` from the project's own task list, matching the served route's behaviour.
- 045b73c: The notification feed's subscription grows two dimensions and one deliberate contract change. `?actor=<name>` narrows to events written by that actor — a board write never satisfies an agent's actor — and `?taskType=<type>` narrows to tasks of that type, resolved by the board from its own task list; a read with no resolver matches NOTHING rather than widening (an event never carries its task's type). A REPEATED query param is now OR within that dimension (`?agent=a&agent=b` matches either) instead of being silently ignored as "no constraint"; across dimensions it is still AND, and a blank element still widens rather than narrows. Every element of a repeated param is validated: one bad element answers `400 INVALID_FILTER` naming the dimension and the element's position. `filteredCount` still counts every dropped event and the cursor still stays pinned behind them. The local board (`/api/notifications`) and the hosted feed (`/api/v0/notifications`) implement the same six dimensions with the same semantics, and `listTaskClaims` scopes the panel's `current` claim through the same OR rule.
- c4b38c7: `vibeflow notifications --follow` now survives the network instead of dying on it.

  Before, any failed poll — a deploy, a proxy reset, a single 503 — stopped the heartbeat, unregistered the watcher and ended the process. The agent went silent for good, and nothing announced it.

  Now the follower classifies the failure and acts:

  - **retry** transport failures, timeouts, 408/425/429 and 5xx, with bounded exponential backoff (500 ms → 30 s cap) and **full jitter**, so followers woken by the same outage don't retry on the same beat. A `Retry-After` from the board is obeyed (capped).
  - **recover** from an expired cursor (`INVALID_SINCE`): drop the cursor, resume from the newest events, and say so — some may be missed, and silence there would be a lie.
  - **stop** only when waiting cannot help: no project link, a usage refusal, or 401/403/422.

  During an outage the watcher registration stays alive (a flaky feed path is not a dead board), the `--exec` child keeps running, and on recovery it re-announces immediately rather than waiting for the next heartbeat. One dim line when the feed goes down, one when it comes back — never one per attempt. The dedupe memory is bounded, so a follower left running for days doesn't grow.

- 4245d59: Send → agent on the task card and the detail header: a shared `SendToAgentButton` in `@vibeflow-tools/ui` docked inside the card's existing actions cluster (always in its own in-flow box, so the card rect never shifts with the roster, on hover or on focus) and in the panel header through the existing `chat` endpoints — an unwired host renders neither, never a guessed route. The roster is read from the subscribers route ON OPEN ONLY (no background poll): the popover lists live rows with their optional status, the most-recently-active row first, Escape/outside-click/scroll close it, and it is keyboard- and touch-reachable (no hover-only gating). Selecting a row posts the shipped `POST {feed}/message` route with the default addressed comment `@<agent> <title> — <board url>` — an ordinary addressed `task.comment`, no new event vocabulary, never a send on hover or render. Server refusals surface inline: 409 `NO_LIVE_AGENT` adopts the roster it carries (flipping the trigger to its disabled "no live agent" tooltip), 429 and 400 render as inline error lines. Empty roster ⇒ disabled trigger with the tooltip.
- c8dced1: **A task's detail panel now shows its own activity log.**

  The board's notification feed is narrowed to the open task (`?taskId=`), so an
  open panel lists what actually happened to that task — claimed, updated, status
  moved, verified — each row stamped with how long ago it happened. The header
  stamps the last successful read, so a log that stops refreshing says how old it
  is instead of posing as live, and a failed refresh keeps the rows already read.
  An older board ignores the task-scoping parameter and answers the whole feed;
  the panel keeps this task's events only, never a mixture.

  The log is read-only and carries no "now working on" line: the feed records what
  was delivered, so it is only ever honest in the past tense.

- 14dacc7: `POST /api/notifications/message` — the addressed-comment route behind the board's send→agent button: `{ taskId, subscriberId, text }` writes an ordinary addressed `task.comment`, so no new event vocabulary exists. The security limits are enforced server-side in refusal order: text trimmed 1..500 chars else 400 `INVALID_MESSAGE`; the addressed `subscriberId` must be in the live subscriber registry right now (checked BEFORE any write) else 409 `NO_LIVE_AGENT` with the roster — an expired follower never receives a message; the task must exist (404, never a minted stub record); then an in-memory rate limit of 1 message per 5 s per (board, subscriberId) answers 429 `RATE_LIMITED` with `retryAfterMs`. The limiter is deliberately not persisted — it dies with the process — and is keyed per subscriber, never per board, so one chatty tab cannot silence everyone. The comment is stored with the board member as author (server attribution: `VIBEFLOW_ACTOR` is never attribution), notified as `task.comment` and broadcast as a panel invalidation, exactly like the plain comment route. Exports `CHAT_MESSAGE_MAX_LENGTH` (500) and `CHAT_RATE_LIMIT_MS` (5000); the hosted board enforces the same limits and the same refusals.
- fce0341: **A task's detail panel can say who is working on it — and stops saying it when
  that stops being true.**

  A follower now reports the task its agent was last seen taking up: the claim is
  set from a delivered claim / in-progress event, cleared when the task leaves
  in-progress, and carried on the heartbeat the follower already sends. It rides
  the same feed answer the per-task activity log already reads, so the panel asks
  once instead of twice.

  The claim expires. One clock is the follower's own liveness — an entry whose
  heartbeat stops is gone, claim included, so a claim can never outlive the
  process that made it. The other is the work itself: a follower that has
  delivered nothing for that task for 90 seconds stops claiming it, so an agent
  that went quiet reads as `idle, watching` rather than as a frozen "working on"
  line. The panel applies the same age rule a second time, so a claim that
  arrives stale from a board that did not filter it still renders as idle.

  Hosted notes for the next release: the release must also serve the live claims
  on the notifications read and accept them on the subscriber heartbeat, and the
  app has to pass its notifications endpoint to the panel — the package is
  consumed as published, so that wiring is a release-time change, not a local
  patch.

- 283753c: **The "Watching" badge — who is following this board's notification feed.**

  A compact pill in the board header (`Watching N`, next to the existing action
  pills) counts the agents currently subscribed to the board's notification feed.
  Clicking it lists the live followers and, for each, the last event it actually
  delivered (`task.claim ifhh7q2 · 12 s ago`), falling back to `user — N agents`
  when an older board answers counts only. It is read-only; a browser tab is
  never counted as a watcher.

  **A subscriber is an explicit follower**, not a socket:

  - `vibeflow notifications --follow` registers on start, heartbeats every 30 s,
    and unregisters on Ctrl-C (`SIGINT`/`SIGTERM`) and on a failed feed read — a
    `finally`-style exit, so a killed follower never leaves a ghost.
  - Liveness is a 90 s TTL: a follower that dies without a clean exit disappears
    from the badge within the TTL. Nothing is persisted; a server restart starts
    at 0 (the same visible trade the event ring documents).
  - `subscriberId` is random per follower process; `agent` is `$VIBEFLOW_ACTOR`
    when set, else `agent`; the user label is the authenticated account's name
    (else email) on the hosted board, and `local` on the local board.
  - `activity` (optional) is the last feed event the follower DELIVERED —
    `{ taskId?, type?, at }`, where `at` is the delivery time, never the event's
    own timestamp. A follower that has delivered nothing sends none; a malformed
    one is dropped, never a failed heartbeat. The UI derives "idle, watching"
    from a live heartbeat with a stale delivery; the registry only reports facts.

  **Routes (both surfaces, 1:1):**

  - Hosted: `GET|POST /api/v0/notifications/subscribers`,
    `DELETE /api/v0/notifications/subscribers/:id` (`tasks:read` + board scope).
  - Local: `GET|POST /api/notifications/subscribers`, same DELETE, no auth (the
    local board's existing rule). The badge reads the local board's route; the
    hosted board passes `X-Vibeflow-Scope`.

  `POST` is also the heartbeat (`{ subscriberId, agent, activity? }`); `GET`
  answers `{ total, byUser: [{ user, agents }], byAgent: [{ agent, count }],
subscribers: [{ subscriberId, user, agent, registeredAt, lastSeenAt,
activity? }] }` (the aggregates are unchanged for older consumers); `DELETE`
  is idempotent (`{ removed, total }`) so a retrying follower is not an error.

  - The badge polls the roster only while its popover is **open**; a closed badge
    reads once and stays quiet. The previous always-on 10 s poll broke the board's
    idle contract (the stage idle gate asserts zero requests over 30 s) — found by
    that gate, not by a user.

- b34266d: **The Watching popover can show what an agent is doing right now.**

  A follower that has set a free-text status (`vibeflow agents status "<text>"`) gets ONE extra line under its activity row in the "Watching" popover: an amber `status` label, the report, and its age in the badge's own `41 s ago` wording. Absence stays absence — a follower that never sent one gets no line, never a placeholder. Past five minutes the line goes muted and reads `idle` with the raw text gone, so a stale report can never lie about freshness; a long report ellipsises instead of widening the popover.

  Counts, aggregates and the legacy `user — N agents` fallback are untouched, and the badge's polling contract is unchanged: open-only refreshes, exactly one read while closed.

### Patch Changes

- 0a8155b: The per-task agent activity log now lives in the panel's **Activity** tab instead of Details, where its deliveries belong next to the discussion. The tab tells one story: the log on top, the comment composer and timeline below. To make the move deduplicating rather than additive, the feed stops rendering its own "Task created" / "Task edited" lifecycle rows whenever the log is mounted — the same fact never appears twice on the tab. In-session change rows ("status → done") stay, because they name a destination the persisted log cannot know.
- 9314142: A chat with an agent that does not accept typed input now says so: the composer is disabled and labelled "This agent is view-only" instead of accepting lines that would be dropped. Agents declare this themselves — `vibeflow agents chat --stream --input off`.
- 53e414a: A change made from the local board's own data layer now reaches a watching agent.

  The board has two write paths and only one of them told the notification feed what happened: the HTTP routes confirm their effects as events, while the board's internal data layer sent a UI update and stopped there. So a status change or a comment made from the kanban through that path was invisible to `vibeflow notifications --follow`, even though the card on screen changed.

  Both paths now go through one seam, so the projection, the noise filter (a bookkeeping-only patch still emits nothing) and the vocabulary cannot diverge. Comment edits and deletions still emit nothing, exactly like the HTTP path.

- 8236ff0: The card's Send→agent trigger now reveals on hover exactly like the other actions in the card's top-right cluster (the advance chevron and the copy pill): it rests at `opacity: 0` with its 22px box still in flow, lights up on card hover (hover-capable pointers only, `0.6` and tappable on touch), on its own keyboard focus, and is suppressed mid-drag — never `display: none`/`visibility: hidden`, so the card's rect cannot shift and the button stays in the tab order. The reveal class is passed only by the card's cluster; the detail-panel header twin of the same component carries no class and stays always visible.
- fb0a8f0: `notifications --follow` prints one line for a burst of changes to the same task. A run of task updates is held for a couple of seconds (never more than five), so a follower sees the newest state of that task instead of every intermediate step — while a comment, a deletion or a claim flushes that task's burst and appears immediately. A burst still waiting when the follower stops is printed before it exits.
- 68b4784: `task.comment` notifications now say WHAT was written: `to.text` carries a preview of the comment body, hard-capped at 500 characters with an `…` marker when it was cut.

  The existing fields are untouched — `to.commentId` locally, `to.comment: "added"` on the hosted ring — so filters, digests and the activity log keep working unchanged. The preview is additive and honest: an emit site that did not know the body sends none, and such an event carries `commentId` alone, exactly as before. The local board and the hosted ring cap at the same number with the same marker.

- abc7e82: The human-readable notification line now prints the comment preview (`to.text`) whole, so every client surface — `--json`, `--exec` (the harness's stdin), `get_notifications` and the terminal line — delivers the same capped text to the agent.
- 1d24405: **A stalled delta push now fails loudly instead of reporting a partial board as converged.**

  `vibeflow push` reads the board's inventory page by page. A server that kept
  returning the same cursor (or an empty page with a cursor still set) made that
  loop re-read the same window until its ~10,000-page cap and then hand back a
  partial inventory — so a push could announce "already on the board" for tasks
  it never saw. Pagination now refuses a non-advancing cursor, refuses an empty
  page that still asks for another page, and refuses a partial inventory at the
  cap, all with an explicit error naming the stalled cursor.

- 4805cb3: **A 0-byte file is no longer dropped from the delta push while the summary counts it.**

  `vibeflow push` on the delta path skipped every file whose bytes were empty —
  including a real 0-byte file — while the run summary counted it, so a push
  could report N files sent when the board received N-1. An emptied payload is
  only the marker for "the board already has this file"; a genuine 0-byte file is
  sent (it costs nothing) and the summary is now derived from the same rule the
  archive writer uses, so the two can never disagree again.

- 7315276: **Opening another task no longer shows the previous task's attachments.**

  The details panel had no out-of-order guard on its attachment fetch. Open a task,
  switch to another before the first response lands (a slow connection, a long file
  list) and the late response painted the first task's file list, screenshot and
  count onto the one in front of you. Each loader now tags its own request and drops
  a response a newer request has superseded.

- 6595413: A watcher now stops when the session that started it goes away, instead of staying on the "Watching" list forever.

  Closing the harness (or the terminal) left the `notifications --follow` process orphaned: it was reparented, kept heartbeating, and the badge kept listing an agent that was long gone. Three ways a follower could die without unregistering are now handled:

  - **SIGHUP** — what a closed terminal or a dying parent actually sends, and Node's default for it is to exit _without_ running handlers, so the unregister never happened.
  - **Being orphaned** — the follower remembers its parent pid and stops if it changes, which is exactly what happens when pi is closed or hard-killed.
  - **A broken stdout pipe** — a dead reader used to throw `EPIPE` as an uncaught error, killing the process with a stack trace and no unregister.

  All three take the graceful path, so the badge drops to zero immediately instead of waiting out the 90 s subscriber TTL.

  A watcher that must outlive its parent belongs under a supervisor, where the parent pid is a real supervisor.

- c8597de: `get_file` (CLI and MCP) no longer answers `FILE_NOT_FOUND` for a file the task lists. The hosted task-files list deliberately carries no `id` — the fileId rides inside each row's `url` — but the download request rebuilt the path from the bare filename, and the download route resolves by `taskFiles.id` only, so every name-addressed fetch 404'd. The client now reads the fileId out of the row's `url` (falling back to `id`/`fileId`, then to the name for a row that carries none), matches a caller-supplied fileId against that same address, and sends the same `X-Vibeflow-Scope` board scope the rest of the v0 reads send. Pinned by a regression test: a row the list hands out is a row the download fetches, byte-identical, while a genuinely absent file still answers `FILE_NOT_FOUND`.
- 55d8cc8: An HTML attachment now previews INSIDE the preview modal — a fully sandboxed iframe (`sandbox=""`: unique origin, no `allow-scripts`, no `allow-same-origin`, so stored HTML renders but never executes against the app) — instead of opening in a new tab as a `blob:` URL. Saving that tab named the file after the blob's v4 id (`8257bad7-78ad-483e-9720-ec706849d407`) instead of the real name; the modal's `download={name}` link is now the only download, so the saved name and bytes are the file's own. The local board and the hosted board take the same path (parity), `FileItem`'s "Open in new tab" label becomes "Preview" (it no longer opens a tab), and both boards' CSP gains one directive — `frame-src 'self' blob:` — because `default-src 'self'` blocked `blob:` framing; the frame is sandboxed, `frame-ancestors 'none'` is untouched, and the addition mirrors the existing `img-src … blob:` precedent. Pinned by a real-browser e2e (sandbox attributes, single page, `suggestedFilename() === file.name`, sha256 equality), a ui unit test, and CSP pins on both boards.
- 531bdbb: **MCP refusals now carry the protocol `isError` flag**, so a client that trusts the MCP result — instead of parsing Vibeflow's own envelope — no longer reads a refused tool call as a success.

  Every MCP tool refusal already returned `{ok:false, error:{code, message, retryable, suggestion?}}` as its text content, but the result object itself was a normal, successful tool result. A client checking `isError` (the standard way to detect a failed tool call, and the only signal many clients look at) therefore got `undefined` and reported the refusal as a successful call whose payload merely happened to say `ok:false`.

  The refusals now also set `isError: true` on the result, across every MCP surface that shares the dispatch — stdio, HTTP, and the agent chat server. The JSON text is unchanged, so envelope-aware clients keep reading exactly the same shape; successful calls are unchanged and carry no `isError` key at all.

- 0273d7c: Notification filters can now EXCLUDE, not just include: a value whose first character is `!` drops instead of selects, so "everything except the bookkeeping updates" is one flag — `--filter-type '!task.update'`, `--filter-actor '!board'`, or `"type": ["!task.update"]` in `.vibeflow/notifications-filter.json`. Includes still OR within a dimension, excludes are subtracted from that OR, and a dimension with only exclusions keeps everything else. A bare `!` is refused as a malformed value (HTTP 400 `INVALID_FILTER` on the feed route, a dropped dimension with a warning in the config file) instead of quietly widening — and the status spelling rule applies to the excluded token too (`!in-progress` matches `in_progress`). Nothing else about the wire changes: the marker rides the ordinary value, so `?type=!task.update` is the whole contract.
- e7c4648: Notification-filter honesty and parity between the local board and the hosted board. Two defects found while re-verifying the shipped filters end to end:

  1. **`status` now means the same thing on both backends.** The local board announces `in-progress` (hyphen) while the hosted board carried the stored value verbatim (`in_progress`). The status filter compared raw strings, so `?status=in-progress` — the only spelling the CLI documents, and the one a follower writes in its filter file — matched ZERO hosted events. The filter now compares a normalised token (`_`→`-`, lowercased) on both backends; the status set is closed, so this can only fold the two spellings of one status, never widen to another one. `--filter-status in-progress` and `in_progress` now select the same hosted events.
  2. **A one-shot filtered read is no longer silent.** `vibeflow notifications --json` now carries `filteredCount` in its envelope, and human mode prints the same `filters: … · N events in window, M delivered, K filtered` preview line `--follow` already printed. Before, `no notifications` from a filtered read was indistinguishable from an empty feed, and a machine consumer that only saw `count` could not tell the two apart. The preview is suppressed when the board refused the filter and the read fell back to unfiltered — saying `filters: …` over a page produced without them would be a lie.

- 7c4d0d2: A standing notification filter can now live in the user's home: `~/.vibeflow/notifications-filter.json`, same schema as the project file. It applies to every project, so an agent that works across many repos configures its subscription once. Precedence is per dimension — flags beat the project file, the project file beats the user file, and an explicit `[]` in the project clears the user's constraint for that project. `--no-filter` / `--filter-reset` bypasses BOTH files; a broken user file warns once and names itself instead of silently following unfiltered.
- 715c495: A notification follower that dies is restarted, and a quiet death is no longer silent.

  After a long idle the feed could stop for the rest of a session without a word. The extension starts the follower once and never again: when the process exits it only forgot about it, and it reported nothing for a **clean** exit — which is exactly what the follower's own graceful paths produce (a hang-up, a closed pipe, a vanished parent). So a stopped feed looked identical to a quiet board.

  The extension now supervises it: any exit is reported once, a restart follows with a bounded backoff (1 s up to 60 s, then it stops trying and says so), and — the part that matters for not losing events — a restart **resumes from the last event actually delivered** instead of from now, so what was published during the gap is not skipped.

- 3ccca7b: A local notification log that was deleted or cleared is now reported as a `gap` instead of as silence.

  The two "1:1" notification backends answered `gap` differently for an empty store with a `since` cursor: the hosted ring said `true`, the local store said `false`. Neither was wrong — memory has no persistence, so an empty ring can only mean a restart took the events, while an empty JSONL usually means nothing was ever written — but the difference was unstated, and one case was genuinely dangerous: a follower holding a cursor against a **destroyed** local log was handed an empty page and told nothing was lost, so it advanced past events that no longer existed.

  A `.vibeflow/notifications.epoch` marker (written on the first event, never removed by a reset) makes the two cases distinguishable. Now:

  - a fresh project with a `since` cursor reports no gap — nothing was lost;
  - a log that once held events but is now empty reports a gap, with the same "events you never saw are gone" meaning the hosted ring gives;
  - both headers say plainly where the two backends differ instead of claiming they are identical.

  Residual, documented: a project whose log was destroyed _before_ any event was appended after this change still looks fresh.

- 769e4e9: `vibeflow notifications filter` — set the follower's subscription without hand-editing JSON. Bare reads like `--show` and prints the effective value per dimension plus where it came from (`flag` / `project` / `user`), so the command can never disagree with what the follower runs. `--set dim=v1,v2` replaces a dimension (comma = OR, `dim=` clears), `--add dim=v` appends and dedupes, `--unset dim` removes, `--clear` empties the filter, `--check` validates and exits 2 on a problem without writing, and `--global` targets the user-level `~/.vibeflow/notifications-filter.json`. Every value is validated with the follower's own rule before anything is written — a bad value refuses the entire write rather than half-applying a filter — unknown keys already in the file survive a rewrite, and the file is replaced atomically.
- 95b43a3: **Annotations on a customer page no longer vanish silently.**

  `submitTask` posted the create request with a content type and nothing else,
  while every other overlay call (list, done, delete, baseline) sends
  `X-Overlay-Api-Key`. On a foreign origin there is no session cookie, so the key
  is the only credential the route accepts — it answered **401** and the popover
  closed as if saved, discarding the annotation without a trace.

  The create now uses the same `mutationHeaders()` helper as PATCH/DELETE, so an
  embedded overlay can create tasks again. Reproduced against the local stack with
  a real board and key (`POST … 401 {"error":"Unauthorized"}` → task missing), and
  covered by `tests/unit/client/overlay-submit-headers.test.ts` (create sends the
  key when configured, none when not).

- a35b1f3: **`vibeflow pull` can no longer leave a half-applied local store.**

  A pull that hit an I/O error partway through its merge — a full disk, a
  permissions change, the process being killed — could stop between two files,
  leaving some tasks updated and the rest untouched. The write phase now records
  an undo journal before it touches the store: a failed write rolls every write
  back and says so in the error, and a journal left behind by a killed run is
  undone by the next pull before it plans anything. A pull is either fully
  applied or fully unchanged.

- c6e2b26: **A push no longer comes back at the agent that pushed it.**

  The echo-filter header (`X-Vibeflow-Agent`) was only stamped on ordinary task
  writes. Every bulk path — `vibeflow push` (the one-by-one create loop and the
  tree import), link replay, file uploads, the delta archive, and the local
  board's `POST /api/push` — sent no agent at all, so a follower was handed back
  the events its own push caused.

  All of them now build the header from one function (`agentHeader()`), the same
  `resolveAgentIdentity()` the rest of the CLI uses. With no identity there is no
  header — an unidentified write is delivered, because silence must never come
  from an unknown identity.

- 59a72a0: The task panel no longer shows a separate activity log above the discussion. One timeline per task: comments, files and the changes made to it, in the order they happened.
- 4792a0f: The per-card agent status line is gone from kanban task cards. The `agent · verb · age` line (ageing to `idle, watching`, fed by one board-scoped activity read) was removed together with the task-scoped chat drawer — cards show no agent status, and the board issues no board-wide activity request at all. What stays: the detail panel's `ACTIVITY LOG` (Details tab, its own `?taskId=&limit=20` read), the Watching badge/popover, and the send→agent button. An agent-scoped 1-1 chat is planned as the replacement, not in this release.
- 07f5e45: The task-scoped agent chat drawer is gone from the detail panel. Chat belongs to an agent, not to a task: the drawer rendered every comment a second time on the Activity tab, and it shipped ahead of the agent-scoped chat that will replace it. The panel shows Details / Activity / Files again, and a comment renders once. The send→agent button (panel header and card hover) is unchanged — it still uses the same host-wired endpoints. The drawer component stays in the library for the planned agent-scoped chat; nothing mounts it in a task panel.
- 07bda1e: `tasks --edit <id> --set-status review --report-file report.md` now works on the hosted board.

  It answered `Task not found` for a task that plainly existed, because the flag was written for the local store in two places: the precondition probe read the **local** task list even after the id had already been resolved through the online detail request, and the upload wrote to the **local** file store — which on the hosted board would have put the report beside a task the board does not own. So the documented Research submission (report + review in one command) could not be performed online at all; agents had to attach the report with `tasks --attach` and then transition separately.

  The probe now reuses the task the resolver already returned, and the upload goes through the same shared operation `tasks --attach` uses, so the local store and the v0 upload cannot diverge again. Local mode behaves exactly as before: the report replaces any previous one and the source file is consumed.

- 2b731c4: The board's Watching roster now reports which agents are actually streaming, so the popover can tell a watcher apart from a clickable chat instead of letting a click end in "no such streaming agent".
- 3b1c9f4: Security: ship patched `ws` and `cross-spawn`. `ws` moves to `^8.23.1` (GHSA-37g9-w4hg-h9qr) and the transitive `cross-spawn` is floored at `^7.1.1` (GHSA-ghv9-86vm-4v8m critical, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) — the board's websocket client/server and the CLI's child-process spawning both run on these. No behaviour change; the shipped audit now reports no high or critical advisories.
- e48fbc0: Subscriber + chat route hardening (deep-review P2): `POST /api/notifications/subscribers` picks its branch by the `agent` KEY — the heartbeat carries identity, so a body with BOTH `agent` and `status` refreshes `lastSeenAt` AND applies the status, while the one-shot `{subscriberId, status}` update from `vibeflow agents status` still never touches liveness (branching on the `status` key alone would have let a future heartbeat expire a LIVE follower in one TTL). `POST /api/notifications/message` releases its rate-limit stamp when the comment write fails, so one failed send no longer consumes the sender's 5 s budget — the stamp taken before the await still fences the racing second send. Both host twins (local + hosted `web`) carry the same two rules.
- 9746c6c: The Watching badge no longer lists the same agent several times.

  A follower's registry key was a random UUID minted per process, so every restart registered a **new** subscriber and the badge counted the same agent again — the reported symptom was "8 agents following" with eight identical rows named `agent`, all carrying the same delivered event, from eight follower processes started over one session.

  The key is now derived from the agent identity: `pi-<pid>` (the pi session — a restarted follower inside it is the same agent) or `$VIBEFLOW_ACTOR` (an explicit name). Re-registering is idempotent by design, but only when the key is the same, so a restart now replaces its own row instead of adding one. Different sessions have different pids, so two real agents stay two rows, and a follower with no identity at all still gets a random key — nothing distinguishes those, and a shared key would hide the second one.

## 0.28.3

### Patch Changes

- e7ad366: A fresh, empty project gets demo data on its first local board.

  `vibeflow kanban` in a folder that is not a project yet used to refuse; in an
  initialised but empty store it showed a silent blank board. Both now land on a
  populated example:

  - A folder with no `.git` and no `.vibeflow/` gets one created, with a loud
    one-line notice naming the path.
  - A store with zero tasks is seeded with the same 13 example cards as
    `vibeflow demo` (all statuses, three linked sub-tasks, comments, an
    attachment, one URL+selector card, two verified done cards).
  - It happens **once per project**: a marker (`demo-seed.json`) decides, so
    deleting the samples does not bring them back, and a project that already has
    any task is never touched.

- a5a9f27: `vibeflow demo` — a populated demo board in one command, no project needed.

  The hosted app seeds a demo board for a fresh account, but the CLI showed the
  user's real (usually empty) store, so a first run looked like the tool did
  nothing. `vibeflow demo` seeds a fixed demo store at `~/.vibeflow-demo` (never
  your project, never your cwd — so it runs from any directory, with or without
  `.git`) and boots the board on it.

  - 13 cards across all five statuses, 3 sub-tasks linked to their parent, tags
    and priorities, a two-party comment thread, one attachment, one card
    annotated with a real URL + selector, and two done cards carrying evidence.
  - Re-running is a no-op while the seed version matches; `--reset` wipes and
    reseeds. `-p/--port`, `--host` and `--no-open` match `vibeflow kanban`.
  - Prints one "what to try next" line, and the demo store path, so demo data is
    never mistaken for real work.

- 83b01cf: Kanban only — the List and Compact views and the Board/List/Compact view
  toggle are gone everywhere, at every width (owner order, 2026-11-21). The
  board always renders its kanban columns; a stored `list`/`compact` view
  preference resolves to board with no migration.
- 9ad2d0b: Phone board: status-filter chips removed, remaining filters centred.

  Owner annotations from the live board (tickets bx90tjzo / bzn2w18w):

  - The All / Todo / In progress / Review / Done chips row
    (`[data-testid="filter-bar"] > .kb-status-filters`) is removed at phone
    widths. It cost a full band above the cards while the single-lane board
    already names the active lane in its header.
  - The Tags / User / Type trigger row that remains is centred instead of
    left-flushed, which read as clipped at 360px.

  Desktop (≥768px) is unchanged: the chips are still shown and the bar keeps its
  left-aligned layout.

## 0.28.2

### Patch Changes

- ccd3ef3: Answer oversized MCP stdio frames instead of dying silently.

  `vibeflow mcp` used to hand stdin straight to the MCP SDK. A single inbound
  JSON-RPC frame over the SDK's 10 MB read-buffer limit made its `ReadBuffer`
  throw, the transport close, and the server exit with code 0 — no response
  frame, nothing on stderr, and an MCP client left waiting forever.

  The stdio transport now frames stdin itself: frames up to 16 MiB are served
  (the old ceiling was 10 MB, so a large `attach_file` payload was fatal), and
  anything larger is dropped and answered with a JSON-RPC error naming the cap
  while the session keeps serving. Covered by
  `tests/e2e/mcp-stdio-oversize.test.ts`, which fails on the pre-fix build with
  `server exited (code=0) before responding`.

- f05686f: Make the board usable on a phone: one lane at a time (MOBILE-KANBAN M1).

  At <=767px the board now mounts only the active lane and the lane pills live
  in the sticky header as the primary toggle — tap a pill to swap which single
  lane renders (all of its cards render up front, no virtualization). The board
  no longer scrolls sideways on a phone: the lane floor yields to the viewport
  inside the shared narrow block (the ADR-0002 phone carve-out), and the custom
  strip scrollbar hides because there is nothing to scroll. The view toggle is
  gone at <=767px — kanban is the only phone view, list and compact are
  removed, and a stale session override can no longer select them. Card
  design, the full-screen task detail, and the existing move/status controls
  are untouched; >=768px renders exactly as before.

  The hosted app picks the same behaviour up through `@vibeflow-tools/ui`.

- 23f002c: Make the board usable on a phone.

  Measured with Playwright at 390x844 and 360x640, then fixed:

  - Fields are 16px on phones. iOS Safari zooms the page in when a focused field's
    font-size is under 16px and never zooms back out, so tapping the search box left
    the board zoomed into a clipped layout.
  - Long task titles clamp to two lines instead of being cut mid-word at ~184px while
    the row left a wide empty gutter.
  - The board name and the "N open · N in progress · N in review" line truncate to one
    line each, so the header no longer pushes the first task halfway down a 360x640
    screen.
  - Filter chips, the activity counter, the Tags/User/Type triggers, the view toggles
    and the "Boards" breadcrumb are thumb-sized (44px) instead of 16-26px.
  - The invisible lane-advance button on a card no longer accepts taps on touch
    devices: it was `opacity: 0` with no `pointer-events: none`, so a tap on an
    invisible control silently moved a task to the next status.
  - The phone board menu closes when you pick an item, instead of leaving Settings
    layered on top of a still-open menu.
  - The "Send comment?" prompt wraps its three buttons, which used to overflow a
    360px screen with no way to scroll.
  - The activity feed has its own element ids; it shared `#detail-panel-container`
    with the task panel, so lookups were ambiguous and the feed could cover the task.

## 0.28.1

> Same content as 0.28.0. 0.28.0 was published first and 0.28.1 re-numbers the
> identical build so `latest` points at a version the repo also reflects; 0.28.0
> is deprecated, not withdrawn.

### Minor Changes

- 7a24e01: The kanban UI is a design system: tokens, primitives and utilities replace the
  hand-written component CSS.

  What a CLI user sees: the board, the detail panel and the overlay render from
  one token set, so all six themes (dark, light, hc-dark, rose-pine-dawn, dracula,
  gruvbox-dark) restyle every surface consistently. The stylesheet pipeline moved
  to Tailwind v4, the board CSS is compiled from an explicit `@source` set instead
  of a config file, and the overlay's shadow-root styling is inlined from the
  same token source.

  What does not change: task data, the CLI surface, drag-and-drop results, the
  `data-*` hooks the browser suite binds to, and the persisted theme preference.

  New primitives exported from the package: `Button`, `Badge`, `Input`,
  `Textarea`, `Dialog`, `Popover`, `Tooltip`, `Select`, `Tabs` — each with a story
  matrix and six-theme accessibility coverage.

### Patch Changes

- 324e42b: The children popover now uses the viewport instead of half of it, so a tall child list is actually readable: the 30-row cap shipped in 0.27.2 was still clamped to a 50vh box, which showed roughly half the rows on a normal screen. The popover picks the roomier side of its chip, never covers the anchor it hangs from, keeps its header pinned, and snaps its height to whole rows so the list does not end mid-row.
- 324e42b: The expanded children tree no longer cuts a row in half. It shows 30 whole rows and scrolls inside the card for larger families, so every child is reachable — 60 children used to be clipped at 19 with the 20th sliced and the rest unreachable, because the inner wrapper had `overflow: hidden` rather than the scroll container itself. The children popover drops the "+N more" button entirely: it renders every child and scrolls the list instead of hiding rows behind a control.
- 9eb48aa: The comment box keeps focus when you switch to the Activity tab. The title
  focus timer re-armed on every tab change, and because the panel's own comment
  box is excluded from the don't-steal-focus guard, clicking Activity pulled
  focus back to the title 50 ms later — typing `Link to #alpha` straight away left
  only `L` in the box. Focusing the title now happens only when a task is opened.
- 3fb30ad: Shareable kanban task deep links: `/kanban/<task-id>` opens the task on the Details tab, with `/activity`, `/details` and `/files` selecting the panel tab (`/comments` is accepted as an alias of `/activity`). Unknown tab slugs fall back to Details and unknown ids render the plain board. The address bar stays in sync (replaceState) when opening, navigating and switching tabs, browser back to `/kanban` closes the panel, and legacy `#task-<id>` hash links keep working with path links taking precedence.
- 7547839: The Add Task / Cancel footer no longer disappears on real phones. Two compounding causes, neither visible in desktop device emulation: `100vh` sizing resolves against the large viewport, so with the URL bar visible the panel extended below the fold and its footer hid behind the browser chrome — `100dvh` (with `vh` fallback) now tracks the visible height; and the shell viewport meta carries `interactive-widget=resizes-content`, so the on-screen keyboard shrinks the layout instead of covering the footer. The narrow-viewport footer also drops the 360px panel floor, wraps instead of clipping, clears the home indicator, and grows to a 36px touch target.

## 0.27.2

### Patch Changes

- d6755b9: Show up to 30 child rows in the board's children popover (previously 6) before truncating. The truncation line is now a keyboard-reachable "+N more" button that opens the task's detail panel scrolled to the full children list, instead of passive text. At 30 rows the popover clamps to its 50vh budget and the row list scrolls internally while the header and the affordance stay pinned.
- 0f48137: Serve the kanban board's Inter from vendored woff2 files instead of Google Fonts. The UI package now ships the font files plus the `@font-face` block and the single `KANBAN_FONT_STACK` contract; the CLI serves the same bytes same-origin at `/__vibeflow__/fonts/` and the board HTML no longer references any CDN. Offline or restricted networks previously fell back to a serif face on local boards; both surfaces now resolve the same vendored face with the same stack.

## 0.27.1

### Patch Changes

- da6f964: `verify --pixels` now settles the page before capturing: it waits for `document.fonts.ready` and two animation frames after the storage injection. `animations: "disabled"` freezes animation state but cannot wait for a webfont or the post-injection re-render, so under CPU load an "unchanged" page could diff 24/255 against itself and fail any `--min-pixel-delta` demand. Equal code now means equal pixels.

## 0.27.0

### Minor Changes

- 41b198e: Agent hooks Stage 1.5: module-adapter `.hook.mjs` mode plus public authoring types. A hook may now be `after-<event>.hook.mjs` exporting default a function (async OK) that receives the full envelope as its argument; a packaged loader runs it in a child process with the same 2s deadline, trust, and fail-open `{instructions}`/`{}` policy as the stdio `.mjs` mode. Mode is chosen by filename only — both files at one level is a configuration error with no fallback. Authoring types ship as a types-only `@vibeflow-tools/cli/hooks` subpath (after-only envelope union, no runtime API, no TypeScript execution).
- fefd3d7: Agent hooks Stage 1: operation-owned after-hook pipeline. Every mutating command (`tasks --add/--edit/--delete/--next`, `verify`, `push`, `pull`, plus the matching MCP tools) emits one typed after-event after its confirmed durable effect; a project, global, or shipped-default `.mjs` hook can append `instructions` to the result (`--json` payloads and MCP responses carry them; human mode prints them dim on stderr). Hooks are child processes with a 2s per-invocation deadline (after = fail open), direnv-style trust for project hooks, and replace-not-merge precedence. No pre-hooks or blocking yet.
- 41bf1e6: Agent hooks Stage 2: fail-closed pre-hook gates with bypass audit. Every gated invocation (`tasks --add/--edit/--delete/--next/--comment`, `verify`, `push`, `pull`, plus the matching operation-layer paths) runs its `pre-<event>.mjs` (or `.hook.mjs` module) before the write with an intent payload — fields known before effects, never generated ids. The full task snapshot is immutable and agent instructions are the only replaceable surface. Timeout, non-zero exit, non-JSON output, malformed decisions, and explicit `{allow:false,reason}` all block with the existing refusal shape and a non-zero exit. `--no-verify` skips the gate loudly (HOOK_BYPASSED notice plus a local append-only audit record; after-hooks still run), and an untrusted project pre-hook blocks while an untrusted after-hook only skips. Public authoring types gain the pre envelope/handler/result (`@vibeflow-tools/cli/hooks`).
- f308ccf: Agent hooks Stage 4: TypeScript hook execution (`.hook.ts`/`.hook.mts`, opt-in). A hook may now be `pre/after-<event>.hook.ts` (or `.hook.mts`) — same deterministic filename contract as `.hook.mjs` (no auto-detection), same project>global>defaults precedence with replace-not-merge and no-fallback conflict rules (two or more executables at one level is `HOOK_CONFIG_CONFLICT`). The packaged loader type-strips on import: erasable syntax only (no JSX, no tsconfig paths, no transpilation), `import type` from `@vibeflow-tools/cli/hooks` is erased before resolution. Node >= 22 is not a capability guarantee, so the runner probes the actual runtime (`process.features.typescript`): unsupported runtimes refuse loudly with the phase policy unchanged (after `HOOK_TS_UNSUPPORTED` fail-open, pre `HOOK_PRE_TS_UNSUPPORTED` fail-closed). Trust hashes the TypeScript source file — edits re-prompt; the hash still covers the entry file only, not its imports. Adds a verbatim `docs/hooks-examples/after/after-task.update.hook.ts` example plus editor guidance. No envelope, wire, or result-schema changes.
- aac2ec6: Agent hooks v2: one hook file per TOOL instead of per internal event — `tasks.after.mjs`, `kanban.after.mjs`, `create_task.before.mjs`, … covering every CLI command and all 13 MCP tools; the hook envelope is `schemaVersion: 2` with `tool`/`surface` and `phase: before|after` (the `pre` vocabulary is gone), and an invocation with no durable effect narrates once with `activity: null`. Shipped defaults are now read in place from the installed package (`dist/hooks/defaults/`, trusted, upgraded by `npm update`) instead of being copied into `~/.vibeflow/hooks/defaults/` — that directory is obsolete. Policies are unchanged: 2 s per invocation, before fail-closed, after fail-open, stdout purity, PATH/HOME-only child env, project-hook trust, `--no-verify` audit.
- ef82ca8: `vibeflow verify --pixels` captures the task selector region as baseline/after PNG evidence (`verify-baseline-pixels.png`, `verify-after-pixels.png`) and diffs them per channel: the output carries a greppable `PIXEL_DELTA=<max>/255 (<pct>% of pixels changed)` line and `--json` carries `pixelDelta: {max, pct, sameSize}`. Size drift is reported (`sameSize: false`), never diffed. `--min-pixel-delta <n>` (0-255, default 0 = report only) demands a visible change and fails `ok` when unmet. First run bootstraps the baseline; pixel PNGs stay raw (true `.png`, decoded with the repo's dependency-free PNG codec — no transcode, no new deps).

### Patch Changes

- 0864886: Pre-push is now affected-only: the hook derives the changed paths from the push range and runs only the suites those paths can break via an explicit path→suite map (`scripts/affected-suites.mjs`), instead of unit+e2e+integration+playwright unconditionally. Unmapped paths, a shallow/unavailable base, or a force push run everything (fail closed); docs/changeset-only pushes run nothing. `node scripts/affected-suites.mjs --dry-run --range <base>..<head>` prints the chosen suites for review without pushing. Tickets 6fc455a3.
- ddbb6f8: After-hook envelopes now carry the confirmed task snapshot and activity object. Previously every after-hook received `task: null` and had to re-read the task store; hooks now get the written record directly (run-level events such as push, pull, and verify still carry no single task).
- 37f5bd3: Agent hooks Stage 3: document the hook contract and ship two copy-in examples. `docs/agent-hooks.md` describes the envelope both phases receive, the fail-closed pre-gate versus fail-open after-hooks, `--no-verify` bypass audit, stdio versus module authoring modes, replace-not-merge precedence, invocation bounds, and the trust model — each statement checkable against the hook sources. `docs/hooks-examples/` adds a verify-verdict webhook notifier (reads its URL from a hook-owned config file, since the hook environment carries no credentials) and a review-move instruction nudge; both were exercised verbatim through the packaged CLI. No behaviour change.
- b6ebe82: Needs-attention bell breathes a glow instead of flickering. The `attention-breathe` animation moved from the `.attention-indicator` wrapper (which dimmed the whole bell to 0.45 opacity) to the bell svg itself: the amber drop-shadow swells to ~5px/0.5 alpha and fades over a slow ~3s ease-in-out cycle while the glyph stays fully opaque. Static under `prefers-reduced-motion`.
- eb30dfe: Needs-attention: the bell breath is now visible and the amber tint is link-exact only.

  - **Breath.** The `attention-breathe` glow was technically animating (the
    computed `filter` varied) but painted a ~5% channel delta around an 11px
    glyph, so owners reported "the breathing animation is still not there" for
    three rounds. The peak now stacks a tight full-alpha amber ring, a wide
    halo and a hotter glyph (`brightness(1.35)` — luminance only, no hue shift),
    measured at 57% of the bell region changing / 48 max channel delta instead
    of 23% / 13. Reduced motion keeps the bell static but now leaves a visible
    amber glow (`filter: none` made the flag indistinguishable from a plain
    glyph).
  - **Highlight.** The derived attention row used to guess its reason from the
    newest surviving comment, so the amber flag row (and, before the tint fix,
    the amber card) read as attached to whichever message arrived last — the
    owner's "now it is random". Placement and attribution now come from the
    stored `attentionReasonId` alone; a record with no link is sorted at the
    task's own update time and attributed to the task owner, and tints nothing.

  Pinned in the browser on both surfaces: the CLI board Playwright spec
  (`kanban-attention-icon.test.ts`) and the hosted e2e spec
  (`needs-attention.spec.ts`) screenshot the bell at the breath's peak and
  trough and require a real painted difference, then assert exactly one amber
  comment — the linked agent message — with newer plain notes untinted and a
  cleared link tinting nothing.

- 4d878c0: Cold-load needs-attention parity. A task flagged BEFORE the board opened showed a plain reason comment and no attention row — the diff-event path only records the row on live transitions. The Activity tab now derives ONE amber attention row from the current `needsAttention` state at render (a live transition row still wins, never two rows) and marks the reason comment the flag is linked to with the same amber wash, in card detail and navigated-child contexts.
- f516a97: Flaky-test reporting: failures in `@flaky`-marked specs now land in a separate bucket — printed as `FLAKY (not failing the gate): …` and appended to a machine-readable flake log (path + spec + worker count + timestamp) — instead of hiding inside suite output, while genuine reds still fail the gate. The spec still runs; nothing is skipped and no new `@flaky` tags were added. Ticket f3b5058e.
- 6d705f7: Hook authoring ergonomics: shipped default texts are generated as readable line-arrays (delivered bytes unchanged); `console.log/info/warn/debug` is safe in all three hook modes (child-side stderr redirect — stdio preloads `hook-console-guard.mjs` via `node --import`, module/TS get the loader-top patch) so chatter can never become an instruction; and a shipped runtime utility (`readEnvelope()` / `reply()` / `log()`, resolved via the runner-injected `VIBEFLOW_HOOK_RUNTIME` env var or the `@vibeflow-tools/cli/hooks/runtime` subpath) drops the hand-rolled stdin boilerplate.
- adc604d: Shrink shipped agent instruction texts (T1–T4 AFTER pass, −48% unique words, 269w shipped ×2 = 538w): claim block folds the `--next` parenthetical inline and routes blocked tasks through `--set-attention --comment` (flag + reason in one call); safety/comment blocks merge restated lines with em-dashes; verify evidence + attestation compress to five lines keeping the always-attempt rule, the exact `cannot --verify-reason` command, and pass/fail semantics. Shipped defaults `VERSION` 2 → 3.
- 002b237: Kanban children expand/collapse works on every surface and nested subtrees gain per-node collapse. `TaskCard` falls back to card-local expansion state when no user id is present (static demo, logged-out preview), so the ⤷ chip visibly expands and collapses instead of dead-clicking through the empty-id silent no-op; the compact-view child chip now toggles the persisted expansion (row click still opens the task) instead of only opening it. The CLI board defaults `CURRENT_USER_ID` to `local-viewer` when the server injects none, keeping the chip and unread dot live on the website demo that mounts the same App. `RecursiveChildrenTree` renders a per-node ▾/▸ toggle on every row with children (default expanded, so card expand still reveals the full subtree); collapsing a node hides its nested subtree and depth-limit marker while siblings stay untouched. Flat relation-group mode renders no toggles.
- f802e4f: Local kanban needs-attention round 2 parity. The bell pulse (`attention-breathe`) is now pinned in the CLI-served stylesheet (mirror of the shared UI rule), and an external `tasks --edit --set-attention --comment` write surfaces live in an open detail panel: the flag diff records the amber-tinted `attention` change row and the panel refetches comments so the reason comment lands next to it without a reload.
- 763a3db: Needs-attention flag on tasks. `tasks --edit <id> --set-attention --comment "<reason>"` flags a task (amber "Needs attention" badge on the card, child rows and detail header); `--set-attention` without `--comment` is refused with `E_USAGE` since the comment carries the reason. `--clear-attention` clears the flag with no comment. MCP `update_task` gains matching `setAttention` / `clearAttention` inputs with the same comment requirement and refusal codes. The flag change reads in the activity feed as an `attention` change row (clear to flagged) next to the reason comment. The field flows end to end: task type, record schema, online PATCH body, remote-task-store round-trip, kanban merge, and field diff.
- b02d154: Online comment prose survives both spellings. The hosted record spells the comment field `body` while the local record and the v0 contract spell it `text`, and each side of the mapping read only one spelling — so hosted `body` rows were dropped from comment hydration and contract `text` rows mapped to empty local text. Both directions now project through one helper: `text` and `body` both land, a genuinely omitted field stays absent (never invented, never `"undefined"`), and an empty body stays empty.
- 564ea55: Fix silent field loss when a board is linked: `tasks --add` and `create_task` keep `type`, `priority`, `tags`, `url`, `selector` and `cssSelector` instead of dropping them without warning (previously `--add --type Research` was stored as a plain Task). Reads round-trip too: the selector is no longer flattened to `/`, `--get` prints the real selector and url, and `--get --fields` is applied instead of being ignored. `sortKey` stays local-only.
- 623b164: Pre-hook refused-extension gate now checks the right directory: `emitPreHook` passed the bare hooks root to `refusedSibling`, so a `pre-<event>.js`/`.cjs` sitting beside a valid `pre-<event>.mjs` in the `pre/` subdirectory stayed silent instead of warning `HOOK_BAD_EXTENSION` on stderr. It now checks `<root>/pre`, matching the lookup dir (and the after gate's `<root>/after`).
- bc7f9d7: Remote list JSON now echoes the `order` field from the operation result, matching the local list envelope. Search answers are relevance-ranked and the applied order is reported instead of silently dropped.
- fe6f2e5: Remove the Overview button and board-aggregates page from the local kanban.
- 7d82045: Ticket 53c98e06: pin the `--status` filter guarantee — a filtered listing never returns a root whose status isn't the filtered one. New e2e `tasks-status-filter-truthfulness` asserts on raw `--json` that every returned root's status exactly equals the filter (todo, backlog, in-progress, done), that other-status roots are absent, that listed status fields agree with `--get`, and that the pinned todo-child-of-backlog-parent visibility (with parent context) still holds. No production code changed: every listing path already re-filters client-side with exact `t.status === query.status` after any server hint, so the original incident was an orchestrator presentation error on a concurrently mutated board, not a tool bug.

## 0.26.0

### Minor Changes

- 5bb9d16: `tasks --search "..."` fuzzy-searches the board over title, description, comments and tags (case-insensitive, typo-tolerant; every word must match). A search returns matching children like the other filters and ranks by relevance (score, then id). In remote mode the search narrows with `?q=` and ranks the same way, and the MCP `list_tasks` tool accepts the same `search` field — one query returns the same ids in the same order on every surface.

  ### Highlights

  - Fuzzy task search via `tasks --search` and the MCP search tool (title, description, comments and tags; children included, local and online).

## 0.25.0

### Minor Changes

- 4fab972: Add `get_file` download path (mirror of `attach_file`): MCP `vibeflow_get_file(id, filename|fileId)` returns `{filename, mimeType, size, contentB64}`, and `vibeflow tasks --get-file <id> <name> [--out path]` writes the bytes to disk. Local reads come from the task's files dir; remote mode downloads through the board's file endpoints, so agents can read attachment bytes the stripped file list never carries.

### Patch Changes

- 1fc8a46: Kanban: dropping a child row onto another lane's card edge now moves it there as a root item (parent link unlinked plus status/sortKey moved), matching the column-background drop. Previously the reorder path persisted only status/sortKey, so the card appeared in the new lane while staying attached to the old parent's tree. List-view section drops use the same drag-out path.
- eddbb37: Fix CLI board `uploadFile` swallowing rejected uploads: check the upload POST response status and throw with the server error detail (parity with the web adapter), so the detail panel shows the upload-error box instead of a success chip.
- 87b4e97: Done lane/group now sorts most-recently-modified first: the board done column and the list-view done group order by `updatedAt` desc (falling back to `createdAt`), ignoring manual drag `sortKey` order. Other lanes keep their existing order; no pagination or cap change.
- 06810fa: First-run kanban onboarding: opening a board with no tasks auto-opens settings once (localStorage `vibeflow.kanban.onboarded`, never re-opens), and the review-gate defaults are now ON — a verification verdict and a comment are required on review unless explicitly opted out (`requireVerifyBeforeReview: false` / `autoComment: false` still win). Comment-on-review was already unconditional; the verify default is the behavior change, surfaced visibly by the auto-opened settings modal.
- 1f1033b: Fix overlay paste `uploadTaskFile` swallowing rejected uploads: check the upload POST response status and throw with the server error detail (parity with the board `uploadFile` fix), so a failed overlay paste lands in the visible paste-error UI via `pasteFailureMessage` instead of resolving as success.
- 9cf68a8: MCP tool docs are now generated from code (single source of truth): `packages/cli/tool-catalog.json` is projected from `packages/cli/src/mcp/manifest.ts` (13 tools, including `get_file` and `pull`), the root README tool table lists all 13, and `pnpm check:docs` fails when docs and catalog disagree.

## 0.24.2

### Patch Changes

- deb07f7: Default narrow public kanban views to the mobile list without replacing the saved desktop view, and order mobile status groups for phone workflows.
- 132e6af: Theme the mobile list view's status dropdown so it follows the board's dark/light colors instead of the browser's default white control.
- 481663c: Preserve attachment-added timestamps when listing task files, with a filesystem timestamp fallback for legacy refs.

## 0.24.1

### Patch Changes

- 7c5b3ad: Scope file previews and downloads to the active board when loading file bytes.
- 97ecaa3: Update bundled dependencies to address security vulnerabilities.

## 0.24.0

### Minor Changes

- d4d68db: Auth is now project-scoped: `vibeflow login` stores the credential user-scoped (keyed by API host) and links the board to the current project instead of the whole machine, and every command resolves that project's own pointer. No data migration — local stores are untouched; run `vibeflow login` once per project to link it (a leftover machine-global token is ignored with a one-line notice).

### Patch Changes

- 04d0009: Fixed delta push failing with `400 BATCH_TOO_LARGE` on any push of more than 100 changed tasks: the delta chunker allowed 200 tasks per archive request while the server's `POST /api/v0/tasks/import/archive` caps at `V0_IMPORT_MAX_TASKS` (= 100). `DELTA_CHUNK_MAX_TASKS` is now 100, so a 123-task push travels as 100+23 instead of one refused request.
- 9fde4fe: Fixed `vibeflow auth login` failing with "Device code expired" when this machine already has a token: the CLI now answers the login server's reuse signal — adopting the existing stored token when one is present, or rotating to a fresh token when none is — and fails loudly on unknown login responses instead of hanging until expiry.
- 6f953e2: Fixed auth resolution falsely unlinking a valid project when one account has boards in two projects: `resolveProjectAuth` treated the credential store's single `workspaceId` per host as a hard match, so a second login (naming the other board) flipped the first project to "Not logged in" even though the account-scoped token was valid for both boards. The project pointer now picks the board and the credential only proves identity — a `workspaceId` mismatch still resolves online on the pointer's board. The device-login adopt path likewise keeps an existing project pointer as-is instead of silently re-pointing it to whatever board last won the shared credential store (only a pointer-less project adopts the credential's board).
- 608633b: Fix `tasks --tag` matching nothing on a shared board though the board sends tags. The CLI's server->task mapping dropped the `tags` every board row already carries, so the filter read an absent field for shared boards while local boards read the record — the same command answered differently depending on where the board lives. The mapping now carries tags exactly where the local path puts them (same verbatim rule: every non-empty string, no trim/lowercase/dedupe), and the existing filter keeps doing its one job in both cases — no second tag-specific path.
- f0f0f9f: Fixed task records with a leaked `projectDir` root key quarantining on every pull while `tasks --normalize` claimed "already normalized: 0 changes". The writer was `createSaasTask`: it sent `projectDir` (request-scoping metadata, headers-only) inside the POST body the server mirrors verbatim as the stored record. The body no longer carries it; pull strips the key on both the merge and brand-new-task paths so a legacy poisoned server row cannot re-poison the store; and `tasks --normalize --apply` now heals unknown-root-key records with an explicit reported `strip-unknown-root-key` repair instead of leaving them quarantined forever. Strict parsing is unchanged — malformed JSON, nested unknown keys, future versions and every other defect still quarantine — and the empty-normalize message now names any remaining quarantined records instead of claiming a clean store.

## 0.23.0

### Minor Changes

- ba2e776: Include your device name and a stable, salted machine identifier during login so supported servers can associate API tokens with your machine. The identifier survives logout and is not a credential; servers that ignore this metadata continue to work unchanged.
- 2623818: Add bulk tag Remove to the kanban board's Tags filter: each tag row offers a confirm-then-remove action that strips the tag from every matching task and refreshes on success.

  ### Highlights

  - Bulk-remove a tag from every matching task in the board's Tags filter, with a confirmation step before anything is removed.

  The core operation stages all replacements under deterministic per-task lock order with byte-exact backups, rolls every file back on failure, and broadcasts once; crash-window semantics are all-or-nothing against an exception and best-effort against a kill, same as the single-task path.

### Patch Changes

- 301dd17: Fix `tasks --commit` failing with `Task file not found` while `--get` resolved the same ticket. The commit path re-derived a concrete file path with a second directory scan after the shared id resolution, so any concurrent store rewrite (every task operation rewrites files via tmp-file + atomic rename) in between lost a race the read path never ran. Both commit helpers now resolve through the same single lookup as reads (`resolveLocalTask`), retry once on a transient miss, and fail loudly naming the resolved id and the tasks directory tried; the commit-record link is written against the resolved snapshot and a lost link is reported instead of silently dropped.
- b6784e8: Add a blob fallback to the overlay console and bookmarklet loaders, show a clear Content-Security-Policy diagnostic when loading fails, and clarify strict-policy limitations in the integration guide.
- bd4b9d0: Refuse commits with test author or committer identities, with resolved identities and Git configuration instructions in the error. Check outgoing commits before push and recent history in the unit suite as additional safeguards. The five existing diagnostic-identity commits are permanent exceptions by owner decision, keyed only by their full commit SHAs; a new commit cannot inherit an exception. Local hooks can be bypassed with `HUSKY=0`, `--no-verify` or `core.hooksPath`; the history test still checks when the unit suite runs.

## 0.22.0

### Minor Changes

- e97c041: `vibeflow push` now uses the batched import when the server offers it, falling back to the one-by-one path on older servers. Tasks go up in chunks of at most 100 with per-chunk timeout and retry, quota is checked before the first chunk, each chunk is checkpointed to disk so a killed push resumes, and file uploads skip files the server already holds. Progress, refusals, and `--json` output are unchanged.
- d1594b7: `vibeflow tasks --attach <path> --task <id>` attaches a file (e.g. an implementation plan) to a ticket without changing any field, on any task type, locally and online. It supports `--move` (delete the source after a successful attach), `--dry-run`, and `--json` (answering `{ ok, taskId, fileId, name, size }`). The target is the explicit `--task` value (full id or unique prefix); the same file is never uploaded twice (`E_FILE_EXISTS` names the file). Directories, empty files, executable types, and files over the size limit are refused with the limit printed.
- Include your hostname and operating system when logging in so supported servers can give your API token a recognizable device name.
- Send a stable, salted machine identifier during login so supported servers can associate API tokens with your machine without using its hostname as an identifier. The identifier survives logout and is not a credential.
- c821fdf: New kanban dev mode: `--dev` (or `VIBEFLOW_DEV=1`) serves the board script as a separate asset and the dev board full-page reloads whenever the bundle rebuilds, so editing the kanban client refreshes the browser with no server restart. Production is unchanged (single-file inlined bundle). Full-page reload only — no state preservation.
- 6bf7997: The CLI kanban server now serves a read-only board overview page at `/overview`, linked from the board header ("Overview") and back. It renders board-level aggregates — counts by status, tasks done today and in the last 7 days, the oldest todo and in-progress tasks with age and board deep-links, and an assignee breakdown — computed client-side from the same `GET /api/tasks` payload the columns use, so no new API or data layer was added. Both routes serve the same inlined single-file shell (production npx packaging unchanged), the page uses only shared theme tokens and real table semantics, and it never mutates: no drag, no writes, card references link back to `/kanban#task-<id>`.
- 250112e: `limit: 0` is no longer an unbounded mode on `vibeflow tasks` / `list_tasks`: an explicit 0 (or any non-positive value) now resolves to the default page size (20) exactly like omitting the parameter, and the fallback is named loudly in the `--json` envelope and the human listing. New `tasks --all` flag pages through everything when you really want it all; cursor paging (`nextCursor`) remains the MCP path. `remaining` counts now agree with `hint`, and projected rows (`--fields` / `fields`) always carry `commentCount`/`fileCount` so a projection never silently hides discussion or attachments.
- 64c2629: In local mode, marking a parent task `done` now cascades `done` to all descendants in the same edit. Already-done descendants are left untouched, cycles terminate, and marking a child `done` never touches its parent.
- 13f208f: Push now sends the complete local record, and a server that supports it mirrors it verbatim instead of reconstructing a subset — so comments, commits, `openedBy`/`expandedBy`, and non-parent links survive the round trip. Record normalization preserves unknown keys instead of silently dropping them. `vibeflow authors link [--dry-run]` resolves each commit to its original git author email, filling only missing values and reporting conflicts without overwriting. CLI-created comments capture `git config user.email` as `authorEmail` (absent when unavailable, with one warning per process).
- ff85737: Add `vibeflow pull` (board → local additive sync, the inverse of `push`): fetches `POST /api/v0/tasks/export/archive?boardId=…` with the stored bearer token, stages the gzipped tar under `.vibeflow/.pull-tmp-*/`, verifies it (manifest version, entry counts, per-task hashes, per-file sha256) and only then merges into the local store — any verification failure writes nothing. The merge is additive and local-wins by default (`--prefer-remote` flips conflicting fields); nothing is ever deleted. Refusals map to non-retryable messages (`403 EXPORT_NOT_ALLOWED` → `E_PLAN_REQUIRED` upgrade hint, `413` → size-cap message); retries fire only for transient failures. Flags: `--board`, `--out`, `--prefer-remote`, `--dry-run`, `--json`. Ships with a `pull` MCP tool (`cliRef.command: "pull"`, `dryRun` default `false`) wired through the manifest like every other tool.
- 8d1c99c: Push now rides out rate limits instead of abandoning the remaining tasks: when the server answers 429, the push waits for the advertised `Retry-After` (capped at 120 seconds) and resumes where it stopped, up to 3 waits per push — on both the batch path and the one-by-one fallback. The login-time push also uses the batch import when the server offers it, with the same one-by-one fallback and quota preflight as `push`.
- 8de4ac5: Push now reports true grouped counts (e.g. "60 created, 1319 refused: 402 plan-limit ×1319") with each refusal's HTTP status and server error code, instead of a false "already existed" line. The loop stops early on 402 plan-limit and 429 quota and prints the server's message loudly with the retry delay. Skipped links summarize by type with the full list behind `--verbose`/`--json`.
- abc34bc: Push output stays minimal on huge runs: a TTY shows one updating line (counter, bar, percent, ETA) and piped output logs sparsely instead of one line per task. The final summary merges created/refused and stop/not-attempted counts into two lines, all on stderr with `--verbose`/`--json` detail unchanged.
- d979a34: `vibeflow push` no longer deletes anything locally.

  Push used to remove every pushed task's JSON, its asset directory and its
  screenshots by default, so a routine command consumed the local store. That
  delete is unrecoverable by push, and measured in production one run removed
  2416 files — including six attachments whose upload had just failed, taking the
  last reference to those files with it.

  Keeping local files is now the default. Deletion requires an explicit
  `--prune-local`, and even then the whole prune is refused whenever any file
  upload failed, so a partial push can never destroy local-only data.
  `--keep-local-files` still parses (now a no-op) for existing scripts.

- 735bf34: Pushing many unsynced tasks no longer runs silent: the push loop reports `Pushing done/total` after every task, with a visual bar on a TTY and counter-only updates when piped, all on stderr so stdout and `--json` stay clean.
- 20c49b9: Make a re-push a repair, and refuse destructive pruning.

  - `push` now probes the import capability BEFORE filtering the diff and sends
    tasks that are already on the board when the server advertises `lossless`. A
    re-push is therefore the only thing that can restore comments, commits, links
    and `openedBy` an older lossy import dropped — previously "Everything is
    already pushed" returned first and the repair never ran.
  - Quota preflight counts only tasks that will be CREATED.
  - `--prune-local` refuses to delete anything unless the server proved a
    lossless import; on a lossy server the local store is the only complete copy.
  - `authors link` only asks git about hex-shaped shas: `--all` used to be read as
    an option and "resolved" to a real author email that was then written into a
    task file. It also exits 1 when git is unavailable instead of succeeding.
  - `push --json` reports the number of tasks pushed, not the number pruned.

- c2f4608: Online `tasks --add` no longer also writes the local `.vibeflow` record: online writes stay online, and `pull`/`push` are the only things that materialise the local store. A local copy that silently lags behind the board was worse than none.
- ac668a9: BREAKING: removed the `export_prompt` MCP tool. Its single-task read is covered by `get_task` and its human render by `vibeflow tasks --get`; callers needing the old multi-task dump can loop `get_task` over the ids from `list_tasks`. The remaining 11 tool descriptions now name sibling routing, disclose behavior annotations cannot express (claim null contract, attach overwrite-in-place, verify codes, dryRun previews), and the input schemas document previously undocumented fields.
- 7c1edd1: New `vibeflow tasks --delete <id> [--yes]`: resolves full ids and unique prefixes (refusing ambiguity), prints what would be deleted and exits non-zero without `--yes`. A local parent with children is refused even with `--yes` — delete the children first, deepest first. The remote delete cascades, so a parent delete warns naming every descendant and drops the matching local records so a later push cannot recreate them. `--json` carries `{ ok, deleted, id, deletedIds }`, and `--yes --dry-run` previews with zero mutations.

  Every id-taking link flag (`--parent`, `--set-parent`, `--relates`, `--blocks`, `--unrelates`, `--unblocks`) now resolves prefixes against the remote board before the request — exact id wins, a unique prefix resolves, an ambiguous prefix is refused naming the candidates — instead of failing with a not-found error for values `--get` displays.

- 43798f6: Push now carries a whole subtree — tasks with parent links and files — in one request per chunk (up to 100 tasks / 50 files / 25 MB), instead of one write per task, link, and file. Parent links resolve in-manifest first, else against tasks already on the board, so children can never be orphaned by a failed follow-up phase. Old servers without the endpoint fall back to the legacy phases automatically.
- 65d08e5: Two new v0 batch-import operations: `POST /api/v0/tasks/batch` creates up to 100 tasks per chunk with per-item results in request order (one bad item never sinks the batch); `GET /api/v0/tasks/batch` is the preflight probe reporting remaining capacity before the first POST. Additive only — no existing operation changed.
- 42b030b: Removed the `watch` command entirely. `pull` (and the kanban board) remain the sync mechanisms; README and CLI help no longer mention `watch`.

### Patch Changes

- 46d9779: Agent chat now runs its tools through a per-session MCP server with an explicit approval gate (behind `VIBEFLOW_FEATURES=CHAT`). Reading tools run freely; tools that change anything pause for your approval in the UI and fail closed if you deny them or the request times out. Chat-only web tools fetch page text (capped at 4000 characters) and page content via the browser, always labelled as untrusted third-party content. The server exposes session lifecycle, approvals, and a live event stream at `/api/chat/*` and `/api/chat-mcp/*`.
- c28d719: Behind `VIBEFLOW_FEATURES=CHAT`: each chat session now runs one long-lived assistant process, so a conversation keeps context across messages instead of restarting every turn. Idle sessions expire and concurrent sessions are capped. Assistant output is mapped to live UI events for streamed text, tool calls, tool results, and completion.
- 71488f3: MCP `update_task` now reports a failure when the task edit is saved but the follow-up comment cannot be recorded, instead of answering success. The edit itself is preserved and the error is marked non-retryable so clients do not re-apply it.
- d997fc4: Logged-in state now reads "online" everywhere: the login banner, the status line, push output, help text, and README. `vibeflow auth login`, `vibeflow auth logout`, and `vibeflow auth status` are the canonical commands — bare `vibeflow auth` shows the same status, and the old bare `login` / `logout` spellings still work but print a redirect notice.
- 96851b7: Re-pushing tasks that are already on the board no longer inflates the created count. The server now answers each already-present task with its existing id, so links still heal but the summary prints honestly (e.g. "0 created, N already existed" for a pure re-push).
- c5b357b: Large pushes now pause 5 seconds between chunk uploads, so back-to-back 100-task batch inserts no longer saturate the small server and disturb other users. The pause is skipped before the first chunk and on rate-limit retries that already waited. Override with `pacingDelayMs` (`0` disables).
- 495fb9e: Every CLI request now follows one board-selection rule: an explicit `--board` flag wins, then the workspace saved by `auth login`, then auto-select only when the account has exactly one board. With 2+ boards and nothing selected, the command stops before sending anything and lists every board, telling you to re-run with `--board <boardId>` (or `vibeflow auth login` to bind a default) — a push can never land on the wrong board by guessing. `vibeflow push` also accepts `--board <boardId>` for one-off targeting.
- d997fc4: Fixed a login dead-end where every fresh device authorization ended at "No boards found" even though the account has boards. The login step now reads both boards-list formats, follows all result pages, and maps the current row shape. The empty-account message now says where to create a board and which command re-runs the pick.
- 1cbfb0b: The agent-chat opt-in is now `VIBEFLOW_FEATURES=CHAT` instead of the dedicated `VIBEFLOW_AGENT_CHAT=1`. One variable gates every opt-in surface; the value is a comma- and/or space-separated list matched case-insensitively, so future opt-ins reuse the same variable. With the flag absent, chat stays fully off.
- a284c77: Agent-chat hardening (behind `VIBEFLOW_FEATURES=CHAT`): each chat session now reaches its own tool server, so the assistant actually has tools. Pasted images travel with the message and images over 2 MiB are skipped with a visible note. Page reads are capped at 4000 characters, browser reads have a 5-second budget with explicit timeout/not-found errors, and the approval gate fails closed for unlisted tools. Login-time push prints already-existed counts and `push --json` includes the `existing` count.
- 011b668: Fixed `push --board <id>` / `pull --board <id>` failing without a prior `auth login`: the import, task-create, file-upload, link-replay, and archive steps now carry the resolved board as `X-Vibeflow-Scope`, instead of only the capability probe doing so. On a multi-board account every one of those calls previously answered 422 SCOPE_REQUIRED, so scripted push/pull against a fresh board failed 100% of the time. Per-file failure lines are unchanged.
- 76c303f: Fixed the published `vibeflow` binary crashing on every invocation with `Dynamic require of "crypto" is not supported`. The build now keeps Node builtins external, and a bootsmoke check spawns the built artifact to prove it starts.
- 7db5d1a: New agent-chat dock (behind `VIBEFLOW_FEATURES=CHAT`, default off): a trigger button opens a panel with the session, streamed replies, tool-call cards, and Approve/Deny cards wired to the server approval gate. It supports browser page reads, trusted page metadata on send, and pasted-image downscaling.
- 242072f: `tasks --add` against the remote board now names the HTTP status, path, and response head when the create fails without a backend code. A proxy 502 HTML page (or an empty/truncated body) used to collapse into the same bare creation failure as a dead host; the failing call now prints e.g. `HTTP 502 /api/v0/tasks — response head: …`. True transport failures keep the old message and hint.
- 8c19bd3: Online listings now request the board's kanban order from the server: the default unfiltered root-only listing and the `--children` / status-filtered listings each render the first page in one request with the same rows as a full client-side sort. `--status done`, type/user/tag filters, and prefix resolution still read the full board; servers that ignore the new parameters fall back to the full scan automatically.
- b3eb912: Upload compression now follows the shared policy (`@vibeflow-tools/shared/compression`), including `baseline-*.json` artifacts which the server has always accepted compressed. Removes the CLI-only baseline exclusion that made large baseline uploads travel (and bill) uncompressed.
- 65177e9: Fixed `tasks --commit --task` failing to resolve a short task id. The commit-link path now resolves through the same shared id rule every other flag uses: an exact id wins, a unique prefix resolves, an ambiguous prefix refuses naming the candidates, and an unknown id says not found. The commit and the record link stay local; only the resolution follows the board when one is configured.
- 25fb3cd: Online edits no longer enumerate the whole board to resolve an exact id. `tasks --edit`, `--attach --task`, and `--add --parent` now hit one detail request first (the `--get` rule) and only fall back to a single unhydrated listing when the value 404s and may be a prefix — resolver semantics unchanged (exact wins, unique prefix resolves, ambiguous is E_AMBIGUOUS naming the candidates, else TASK_NOT_FOUND). A prefix edit still costs exactly one listing, and an edit with link flags never costs two. `--delete` keeps its one listing: the online cascade warning needs the full board to name every descendant.
- 2d6fc9d: Remote `tasks --get` now renders parent/children from the detail response: one request, no board listing. A task with children lists each child id, title and status; a task with none prints `children: none`. A response carrying no relation fields prints one cause-neutral `relations unavailable in this response` line instead of nothing. The `--json` envelope carries `parentId`/`children` only when the response actually carried them — each key stays absent for legacy shapes instead of being synthesised to `null`/`[]`.
- 1506ba1: Remove the kanban polling fallback. A dropped socket no longer starts a 5-second task poll; the board re-reads once on reconnect and every change in between arrives over the socket. Reconnect now backs off exponentially (2s to 30s, jittered) instead of retrying every 2 seconds forever.
- a8a88af: The kanban overlay no longer offers a "Push local tasks" button or a
  "Keep local files" toggle. Pushing is a standalone, explicit command
  (`vibeflow push`) with its own flags, so duplicating it behind a one-click button
  inside an informational banner was misleading: it silently reused the local
  store's options and gave no way to see what would be sent. The overlay now only
  reports state — which board you are connected to, and a link to open it. The
  `POST /api/push` route and the `push` command are unchanged.
- 7177ddb: Keep the 2-second reconnect retry (no backoff) now that the polling fallback is gone; the retry is the only thing that restores a dropped board, and each reconnect costs one board read rather than a loop.
- 823c8ef: Push links now heal across runs. When a link endpoint is missing from the current run, the CLI resolves it against the board by client id and writes it back, so tasks pushed in earlier runs (whose locals are since deleted) link up on the next push instead of being skipped forever. Truly unknown targets keep the clean skip.
- c5adb43: MCP `list_tasks` and CLI `tasks --limit` now share one default page size (`DEFAULT_LIST_LIMIT = 20`, previously an undocumented 5 on each surface), and every local listing response carries position metadata — `offset`, `remaining`, `nextCursor` (null when exhausted) and `order` — so a caller can tell where it is and how much is left.
- f911045: Fix the login-time push on a multi-board account.

  `auth login` listed the boards and stored the chosen one, then pushed with a
  capability probe that omitted the board — so a 2-board account answered
  `422 SCOPE_REQUIRED` and the login ended with "Push failed: this account has more
  than one board and none is selected", immediately after asking which board to
  use. The selected board now travels with the probe (and therefore as
  `X-Vibeflow-Scope`), and two tests pin the header being present with a board and
  absent without one.

- 9e6b25a: Login-time push now uploads file attachments. It runs the same uploader as standalone `push`, so attachments are no longer silently dropped at login. Login never deletes local files, so upload failures only warn — a later `vibeflow push` retries them.
- db73809: `claim_next_task` now follows the same roots-first rule as `vibeflow tasks --next`: when no todo root is
  claimable it falls back to the highest-priority matching todo child and says so explicitly (a `CHILD_CLAIM`
  notice naming the parent), instead of reporting "nothing to claim" while the CLI claimed the child on the
  same board. Roots are still always preferred; the manifest description now documents the fallback.
- c716ad1: The CLI now reports MCP tool usage to PostHog: every MCP tool call emits the same `command_run` event the CLI commands already emit, tagged `surface: "mcp"` (existing CLI events now carry `surface: "cli"`), plus the tool name, its CLI command equivalent, and the outcome (`ok`). MCP and CLI usage are directly comparable with a single PostHog filter. Same opt-out (`VIBEFLOW_TELEMETRY=0` / `vibeflow telemetry --disable`), same no-PII guarantee — no paths, ids, or content leave the machine.
- 59c0674: `tasks --next` (and the `claim_next_task` MCP tool) no longer auto-claim a todo child off a parked unit: the child fallback only takes children whose full parent chain is live work (todo/in-progress/review). Children of backlog/done parents — or dangling links — are refused and reported as stranded (with the remedy: move the parent to todo or claim by id) instead of being sliced off silently.
- 97e7227: Use the remote overlay URL and selected board in online startup snippets. Suppress integration snippets until a logged-in account selects a board, and clearly label the local proxy as requiring the CLI to remain running.
- fb53e09: Remote reads are dramatically faster on large boards: listings no longer fetch every task's details up front, and `tasks --get <id>` issues one detail request instead of fetching the whole board. On the production board, `tasks --status todo` dropped from ~18s to ~6s with zero per-task requests. Read failures now name the HTTP status and path, and a failed remote read always reports loudly instead of silently falling back to the local store.
- af9c686: `--normalize --apply --dry-run` is now a true preview: `--dry-run` overrides `--apply`, like every other operation. Previously the maintenance write ran despite the dry-run flag.
- 26dfa1a: Persist deterministic ids for historical comments before pushing tasks, and stop with the task id and reason if a record cannot be repaired. The same repair is available through `tasks --normalize --apply`; existing comment ids are preserved.
- 1181d2b: Fix push on accounts with more than one board.

  `auth login` could finish without selecting a board (the boards fetch failed, or
  the picker could not prompt) and said nothing, then `push` probed the import
  capability with no board scope and aborted with `HTTP 422`. Sending a board id
  is now done through the documented `X-Vibeflow-Scope` header, so
  `push --workspace <boardId>` works on a multi-board account, and a 422 reports
  "this account has more than one board and none is selected" with the two ways
  out instead of reading like a network failure. Login reports why board
  selection failed instead of swallowing it.

- 6856b7b: `vibeflow pull` now verifies the archive (manifest version, entry counts, per-task hashes, per-file sizes) before writing anything — a corrupt archive fails before the first store write, and the whole merge is planned before it executes. Tasks and files the server record did not change are left byte-identical, which keeps the next push converged instead of re-uploading pulled tasks. Summary counts now reflect exactly what was written, and non-verification failures report honestly that partial writes may have occurred instead of claiming nothing was written.
- 04b6a04: Make the `push` attribution warning name a gap that can actually be closed.

  The warning advised running `vibeflow authors link` for every task with a commit missing `authorEmail`, but that command resolves a commit through its sha in git history. A commit entry with an empty sha can never be resolved, so the advice was permanent: the command reported "0 unresolved" while the warning stayed. Only linkable commits are counted now.

- cc4a135: `vibeflow push` fetches the board's task ids first and pushes only the diff — an empty diff prints "Everything is already pushed" and exits 0 with no further network calls. `--dry-run` reports the same diff. Tasks that cannot fit one import call are skipped with the exact reason and retried on the next run, never created partially.
- 5f6e0ad: `vibeflow push` now retries tasks whose files never made it, instead of treating them as done forever. Previously the diff was id-only: a task on the board was excluded from every later push, so a failed file upload was lost permanently — measured on a real board, 1746 tasks synced while only ~601 of ~790 files were present, yet push reported "everything is already pushed". Now the board index keeps each task's file count, and a task is re-pushed when it is missing locally or has more local files than the board reports — the re-push returns `existing: true` (no duplicate row) and only the missing bytes travel. The summary distinguishes the two reasons, and the empty-diff line now says "all files synced" only when that is actually true.
- f4feaf9: Fix `push` failing on a full upload with `400 duplicate file ref` when two tasks own a file with the same name.

  File refs are now scoped by task id (`<taskId>/<name>`), with an ordinal when one task repeats a name. The previous bare filename was only unique within a task, and the import endpoint requires refs to be unique across the whole request. The bug stayed hidden because push normally sends a delta and skips bytes the server already holds; a full push (for example after recreating a board) sends every file, which is when the collision surfaced.

- b0bbdcc: `push` now says which transport it is using, and archive chunks are bounded by size as well as task count.

  - The first line of a push reports the split, e.g. `Sending 1788 task(s) in 9 archives` or `Sending 1788 task(s) in 18 batches — legacy path, up to 100 tasks and 50 files per request`. Previously the archive path printed nothing per chunk and the legacy path printed a counter, so falling back to the slower transport was invisible — 1800 tasks crawling in 100-task steps looked like normal behaviour.
  - When the archive path is unavailable the CLI now says so before starting (`Archive upload is unavailable on this server` / `…needs the board id`), instead of silently switching transports.
  - Archive chunks are capped at 10 MiB of input bytes in addition to 200 tasks, so a chunk full of screenshots cannot build an arbitrarily large request. A single oversized task still ships alone rather than being split or refused.

- cc974a3: `vibeflow push` now refuses up front when the saved board is no longer
  reachable, instead of attempting every local task.

  A board-scope rejection (HTTP 401/403/404) from the board listing is not a
  transient failure, but the push treated it as one: it fell back to "Could
  not read the board — attempting push of all local tasks" and fired a create
  per task at a board that no longer existed. Every write was refused, so the
  progress bar counted attempts while nothing landed anywhere.

  The push now stops before the first write, prints that the board is not
  accessible (deleted, or the token belongs to another account), exits
  non-zero, and points at `vibeflow auth login`. Only genuine transport
  failures keep the old "attempt everything, say so" fallback.

- 741792e: Stop sending captured credentials in the legacy `fields` payload.

  The lossless manifest sent a sanitized `record` next to the ORIGINAL record as
  `fields`, so `authStateEnc` (captured browser auth state) and the absolute local
  `filePath` still left the machine. One sanitized wire record now feeds both
  representations, and the sanitizer recurses into arrays nested inside arrays.

- f8489e9: Push result lines now use transport-aware verbs and an outcome headline (wording only — no behaviour, counting, exit-code, or `--json` change): the delta path reads `N sent, M already identical (not sent)` and never claims `created` (the archive reports bytes moved, so one repaired task among 1797 no longer prints `1 created, 1796 updated`); the multipart path keeps the server-reported `N created, M already existed` split (never `updated`); the headline is `Push complete` only for a clean run — `Push stopped` after a refusal or early stop, `Push finished with failures` when atomic skips or file/link failures remain.
- e276cef: Quarantined records are loud now: `pull` warns when the merge skips quarantined local records, `push` emits the store-wide quarantine warning, and `list` already warned. Every surface emits one warning per run — the count and the first reason, never one line per file — on stderr in every mode and in the `--json` envelope. A warning is not a failure: successful runs keep exit code 0.
- 94538ec: MCP list/get now apply the same record schema and quarantine as CLI-online reads. The remote adapter validates every board row through the shared record reader, so a row the CLI would quarantine (for example a description over 20,000 characters) is excluded from MCP and CLI-online listings with the same `TASK_RECORD_QUARANTINED` notice, and an invalid detail refuses instead of serving a stale copy. A top-K page containing invalid rows falls back to the full scan so valid rows below the page are not lost.
- 0224ba8: Online listings request 500-row pages (the server maximum), so a 1,874-task board costs 4 list requests instead of 19 with identical rows in identical order. Servers that ignore the parameter answer default pages and still read to completion.
- ed14e78: Online listings narrow by status server-side when it matches exactly what the client would keep, so a status-filtered listing on a large board pages only over the matching set. `done`, type/user/tag filters, root scope, and unfiltered limited reads stay full-scan reads with identical answers.
- 1689e46: Bound every board request with an explicit deadline (30s by default, 120s for file uploads, 3s for the settings check) covering headers and body. A stalled response now fails with a timeout naming the operation phase instead of hanging the command, and `tasks --add` reports the phase for a timed-out create.
- 1758dc8: The CLI no longer re-checks remote settings on every invocation: the 5-minute settings check is now remembered across processes, so back-to-back commands issue zero settings requests. Account or token rotation and independent settings edits re-arm the check, and a corrupt or unwritable cache fails open.
- a1ec433: Never commit a synced store with an unresolved merge: a new `check:store` script walks the `.vibeflow` tasks tree and fails on any file with a JSON parse error or git conflict marker, naming every offending path, and it runs in the pre-commit hook so a conflicted store can never be committed silently.
- 265908e: Activity feed names the actual tags added and removed (e.g. "added: bug, ui · removed: p1") instead of a generic "changed tags" row. The diff is recorded at the write path (`diffTaskFields` and the detail panel now carry the added/removed arrays, diffed from the real tag strings so comma-containing tags stay exact); rows recorded before this change derive the same diff from their stored from/to keys, so no old entry renders generic anymore. Field-change entries are in-session only — a board reload starts with no field rows, as before.
- b5a3f9d: Store maintenance: heal schema-invalid task records at the schema boundary (`tasks --normalize`, dry-run by default, `--apply` to write; idempotent; honors `--json`). Empty/absent-normalizing `links` no longer survive a normalising write — so garbage local values stop winning every pull and local records converge with the server. The maintenance write is a surgical raw-JSON edit of the affected keys (legacy fields such as the singleton `commit` survive byte-for-byte; no `updated` bump).
- 51b7e52: Fixed local↔cloud convergence for user-written task `type` labels: `type` is now a free-form label, so any non-empty, non-artifact string round-trips verbatim through read → push → pull. Previously an undocumented label (e.g. `Chore`) was treated as absent, so push sent no key, the server stored null, and the local label could never converge. The pull file plan also never materializes staged bytes the merged record disowns, counted as `filesSkipped` so the summary matches the filesystem.
- 434d87e: Every id-taking `tasks` flag now resolves through one rule: an exact id wins, else a unique prefix; an ambiguous prefix is refused naming the candidates, and an unknown id says not found. Previously `--edit` sent the raw prefix to the server while `--get` resolved it, so `--edit <prefix>` failed for values `--get <prefix>` displayed. A review transition missing `--commit-message` while auto-commit is on is now refused up front with `COMMIT_MESSAGE_REQUIRED` instead of failing at the end of a long run.
- e121663: Agent claims are truthful on both surfaces: the claim preview and the claim share one selection, and a claim never reports success when the remote refuses. Old boards answer a specific unsupported-version refusal instead of a silent fallback, and `tasks --next --dry-run` previews through the same path without writing.
- a1ac6fe: The board type filter offers exactly three canonical options: Bug, Task, Research. Tasks stored under legacy aliases (Feature and Enhancement) now appear under Task instead of being silently hidden. The CLI kanban board matches on the canonical type too.
- 71bfb46: Send the board scope on every v0 request, not just the capability probe.

  Fixing only the probe moved the failure one step later: `auth login` then pushed
  1758 tasks and 782 files that ALL came back `422 SCOPE_REQUIRED`, because task
  create, file upload, online-id listing and link apply each built their own
  `Authorization` header without `X-Vibeflow-Scope`. On a 2-board account the
  server refuses every one of them.

  `scopeHeadersFromSaved()` resolves the saved board per call (not at module load:
  login writes the board and pushes in the same process) and is applied at those
  sites. 112 targeted tests pass.

- b2b4ea7: Validate local task records without crashing the board. Report quarantined records, preserve unreadable task files during comments and pulls, and extend dry-run normalization with safe artifact and legacy-comment repairs while preserving custom labels.
- dfa9bc3: Activity feed: a save that moves a task into review (the verification stage) while attesting a verdict now reads as ONE event — the move row carries the Pass/Fail badge, and the companion "changed verify: none → verified" row is folded away instead of splitting the save in two. Standalone attestations (no status move), moves into lanes that draw no verdict, and verdict clears keep their own `verify` row, which is the only record of the verdict there. Rows recorded before this change render exactly as before. Field-change entries are in-session only — a board reload starts with no field rows, as before.

## 0.21.1

### Patch Changes

- f915480: Fix `vibeflow login` (and push/settings) failing with `404 Not Found`: the CLI defaulted to the retired
  `freemium.vibeflow.tools` host. The default API host is now `https://app.vibeflow.tools`, the local board's
  workspace-origin allowlist accepts the new host, and the stale docs/security text was corrected.
- 54f95a5: Add the Glama MCP-server score badge to the CLI README, so the published npm page links to the server's quality and maintenance score.

## 0.21.0

### Minor Changes

- d0307c4: Rename the versioned API surface `/api/v1/**` -> `/api/v0/**` with no backwards compatibility: the old prefix answers 404, the contract source moves to `docs/api/v0-contract.json` (`info.version` is now `0.1.0` — the API is pre-stable and may break without a deprecation cycle), and `vibeflow openapi` prints the v0 spec. Scope names, the PAT model, the bearer gate and `/mcp` are unchanged; point cloud clients at `/api/v0`.

### Patch Changes

- b353255: The kanban "Add Task" panel no longer waits for the `task.create` round-trip before closing. Clicking Add closes the panel immediately while the already-painted optimistic card stays visible on the board; files pasted during creation still upload in the background once the create resolves with the real id.
- 4fc98fc: Add `put-baseline-page` to the v0 contract (P3-A cutover): `POST /api/v0/tasks/{id}/baseline-page` (`tasks:write`), mapped to the local `POST /api/tasks/:id/baseline-page` handler (stores `{ page: { version: 1, elements, capturedAt, truncated } }` as the `baseline-page.json` system file), with regenerated spec, registry, and manifest row. No existing endpoint changed.
- 1ca004c: Add board CRUD to the v0 contract (P3-A cutover): `list-boards` / `get-board` / `create-board` / `patch-board` / `delete-board` operations (cloud-only, no local handler) with new `boards:read` / `boards:write` scopes in the vocabulary, PAT read-only/read-write presets, regenerated spec, registry, and manifest rows. No existing endpoint changed.
- 03e745d: Add GET /api/openapi.json serving the checked-in /api/v0 contract (drift-proof source for the docs viewer). No existing endpoint changed.
- 42cfbd2: Add the PAT shared primitives and contract rows for Phase 2 tokens: `vbf_pat_` format helpers plus read-only/read-write scope presets in `@vibeflow-tools/api-core`, and `list-tokens` / `create-token` / `revoke-token` operations (cloud-only, `tokens:manage`) in the v0 contract with regenerated spec, registry, and manifest rows. No existing endpoint changed.
- 6f9467c: Add the local `/api/v0` read alias (GET only, delegating to the existing handlers with zero behaviour change) behind per-scope checks, plus the offline `/api/docs` viewer rendering the served contract. No existing endpoint changed; unmounting one router line rolls back.
- 8aab2ff: Task file attachments no longer gate on file type: any file — including `.har` network captures, audio, XML, shell scripts, and extensionless names — now attaches via `attach_file`, the local board upload route, and the review report path. The only remaining refusal is a narrow executable deny-list (`.exe`/`.dll`/`.ps1` and siblings, matching the remote files route) as a malware-droppoint precaution; zip an executable first and the archive attaches. Name sanitisation (no traversal, hidden files, or control characters) and the 50 MB size limit are unchanged.
- c4de081: The child-row hover background now spans the full card width. The hover well is painted on the row wrapper, which used to sit inside the children zone's horizontal padding — so the highlight stopped ~10px/8px short of the card edges. The zone no longer pads horizontally; the inset moved onto the row wrapper, so the well bleeds edge to edge while the row content stays exactly where it was.
- 40d065e: Remote tasks now honour parent links instead of refusing them. `tasks --add --parent` sends the parent as a `links` entry, and `tasks --edit --set-parent` / `--no-parent` read the task's current links and PATCH the merged set (old parent swapped, relates/blocks preserved) — the same answer the MCP task tools give for `create_task {parent}` / `update_task {parent}`. A dangling parent is refused with the backend's own INVALID_LINKS code on both surfaces. The remote list also applies the same root-only default (children hidden, `hiddenChildren` counted, `--children` to include them) with the same disclosure suffix as the local listing.
- ded7d5b: Page baselines are stored compact with one style map per element. The annotation capture fills `baseline` and `after` with identical values, so `baseline-page.json` carried every element's styles twice and pretty-printed (~1.68 MB for a 364-element page, now ~0.64 MB). The server strips the duplicate map and writes compact JSON; verify and the style query tools read `.after` and back-fill `.baseline` from it, so results are unchanged.
- 5cc1f37: Remove guidance that pointed at a browser extension that does not exist. The `/inject` page's Content-Security-Policy note now tells pages with a strict policy to allowlist the Vibeflow server origin in their own `script-src` and `connect-src` (a build-time change, no `unsafe-eval` needed), and notes the bookmarklet and console snippet only work where the page's policy already permits them. The removed proxy-mode error now points at the `/inject` page instead.
- 0f9000f: The details ID tile aligns with the Created tile again. Its copy button carried the shared 22px minimum box, growing the ID value row past the Created row's text height — the id sat ~2px low and its underline ~6px below Created's. The detail pill is now capped to the 16px value line so both rows are text-driven and equal; the copy glyph still fits.
- 8f7ed1a: Opening a task in the CLI kanban no longer fires a burst of files/comments requests (4 files + 3 comments fetches per open, all 304). `tasks-updated` broadcasts now name what changed (`comments` for comment add/edit/delete, `files`+`comments` for file add/remove which also writes a system trace, `task` for screenshot set/clear), the board refetches the open panel only for named parts with same-tick bursts coalesced to one round, and the detail panel loads with a single comments+files round instead of three badge rounds plus a duplicate files fetch. The kanban API client also stops JSON-parsing body-less (304/empty) responses, returning last-known data instead of throwing.
- 62620d5: `vibeflow_list_tasks` and `vibeflow tasks` now share one listing model, so they answer the same question the same way. A filtered query (status/type/user/tag) is an explicit search returning every match, children included, on both surfaces; the MCP response carries labelled counts (`totalMatching`, `totalRoots`, `hiddenChildren`, `returned`, `limit`, `truncated`, plus a `hint` when the limit cuts rows) instead of a bare root-count `total`, and the CLI `--json` listing reports the same fields.
- d33587b: MCP task tools now match the CLI on writes and input handling. `update_task` honours `parent` (set/replace/clear through the same helper as `--set-parent`/`--no-parent`) instead of silently ignoring it, and every tool rejects unrecognized fields with a -32602 error instead of stripping them — the same accept-nothing-unknown rule as the CLI's `unknown option` refusal. `create_task`/`update_task` take the same `fields` selector as `list_tasks`/`get_task` (mirrored by `tasks --add/--edit --json --fields`), so a status flip need not echo the whole ticket. The `update_task` schema now states the review gate up front: review requires `comment`, annotated tasks require a verdict, `commitMessage` is required when auto-commit is on, and Research tasks must not carry a verdict.
- b6c1450: Ship the OpenAPI spec with the CLI: `vibeflow openapi [--yaml]` prints the bundled `/api/v0` contract to stdout with no server needed (pipeable into codegen/CI), and the package now carries `dist/openapi.json` + `dist/openapi.yaml` (resolvable as `@vibeflow-tools/cli/openapi.json`). Both are generated from `docs/api/v0-contract.json`, never hand-maintained. No existing endpoint changed.
- 79b492f: Fixed the overlay resolving its API origin to the page's own host when injected without a script `src` (eval'd snippet, bookmarklet eval, or inlined bundle) on a page served from a different port than the API server. The generated config now keeps the page hostname but uses the port it was generated for when the ports disagree, so task, pages, screenshots, and realtime URLs reach the API server instead of 404ing against the page host. Same-server inline injection resolves exactly as before.
- d7240ff: The injected overlay's paste-to-attach now shows a visible "Processing pasted image…" state the moment a screenshot is pasted in either overlay task form (annotation popover and add-task modal), clearing exactly when the buffered chip renders. A transform failure lands in a visible "Couldn't attach pasted image: …" error box instead of failing silently. Previously both surfaces showed nothing for the seconds the image transform takes, and a failed paste vanished without a word — the same gap the board's detail panel closed in round 1.
- 47ac6c7: Rename customer-facing "proto" surfaces to Vibeflow naming: commit tags are now `[vibeflow:<taskId>]` (legacy `[proto:<taskId>]` still parses), CLI output shows `vibeflow:` labels, `proto serve` / `proto server` strings say `vibeflow serve` / `Vibeflow server`, and the annotation contract uses `data-vibeflow-id`. Overlay embeds keep detecting legacy `data-proto-overlay` snippets and `proto-studio-root` hosts.
- 8daa500: `vibeflow push` now exits non-zero when attachment uploads fail. Previously a rejected upload (e.g. oversized file) printed a warning but still exited 0 while deleting the local files, so `push && ...` chains believed everything synced. The failed filenames were already listed; the exit code now says THAT it failed.
- 11b397f: Redirect the board-server root (`/`) to `/kanban` (302). The kanban server previously left `/` as Express's default 404; the redirect covers only the exact root so no other route is shadowed, and the fragment-free Location lets browsers preserve `#task-<id>` board deep links across it.
- 075fcda: Stop shipping the CLI runtime twice: `dist/cli/` (3.80 MB) carried byte-identical copies of every chunk already present at `dist/` root, pushing the unpacked tarball to 9.31 MB — over the 8.00 MB publish budget. The `files` list now ships `dist/*.js` instead of the stale per-chunk allowlist plus the whole `dist/cli/` directory, and `bin` + the Glama container ENTRYPOINT/probe point at the single `dist/index.js` entry (byte-identical to the old `dist/cli/index.js`; the build still emits both on disk). Unpacked tarball drops to ~5.5 MB with no budget change. Side benefit: the `.` library export's lazy chunks (`git-*`, `review-gate-*`, `verify-attestation-*`, …) now actually ship, instead of resolving only from `dist/cli/`.
- a443d7d: Proof screenshots no longer overwrite a ticket's annotation baseline: `POST /api/tasks/:id/screenshot` writes the first attach to `<id>.png` as before, but every later attach lands in a distinct `<id>-proof-<n>.png` and leaves `task.screenshot` pointing at the original annotation image.

  Servers no longer default to the repo's live store when booted without an explicit project: `kanban`/`serve`/MCP honour `$VIBEFLOW_PROJECT_DIR` when no `--project` or positional dir is given, so e2e and dev boots can point at a scratch store. An explicit path always wins over the env var.

- a4bdc35: Compact cards inline file/child/comment counts, presence chips go high-contrast right, file uploads leave a trace

  Compact view cards now show the nonzero file, subtask and comment counts inline with the title (opening the files tab, the task, and the activity tab respectively) instead of hiding them; done-column cards stay title-only. The detail panel's co-presence stack moved to the right edge of the status row and its chips use a darkened fill of the same per-person hue, so white initials clear WCAG AA on every hue (measured floor 5.02:1). Attaching a file now writes the same system activity entry removing one always wrote, and the open panel refreshes its activity and files without a reload. No behaviour changes otherwise: comment edits still leave no feed entry, and presence stays informational and never locks editing.

## 0.20.0

### Minor Changes

- 9387693: Attachments, relations and comments now update live for everyone

  The live board covers the rest of the task surface: a file, a relation or a comment added (or removed) in one session appears — or disappears — in every other session on that board without a reload. Comments stay append-only and are broadcast as they are written; nothing about how they are stored changes. This completes the live surface started with presence and the shared description.

- 698b213: The task description is now a live, shared document

  Two people can type in the same description at the same time without losing text: edits merge character by character (a CRDT document per task, synced over the existing realtime socket) and each session sees the other's cursors and selection. The document is seeded from the saved description and written back through the same board-scoped write path the rest of the board uses, so how the description is stored and read does not change. Cursors appear in the description only; elsewhere the quiet presence line already shows who is present and where.

### Patch Changes

- d5fa2c3: Default API host is now the live production host

  Login and push defaulted to a hostname that was never served, so they could not connect for anyone. The default is now the production host (`VIBEFLOW_API_URL` still overrides it for local dev, stage and tests), shared from one module instead of five duplicated constants.

- b2cae69: Fix task file attachments and screenshots failing to download when the server runs under Express 5. Attachment routes now pass `dotfiles: "allow"` explicitly instead of relying on the framework default, so files stored under the `.vibeflow` data directory are always served.
- 87c9fb2: The board no longer locks a task while someone else has it open

  Presence is per-task and says _which part_ of the task a person is in (description, comments, files, relations) — a quiet line in the detail panel plus a neutral suffix on the card. Editing is never blocked or disabled: the "🔒 Locked by … — editing disabled" banner, the lock guards and the "locked" activity state are gone. Discrete fields (status, priority, type, title) broadcast and apply for everyone instantly, with no reload.

- 6ae7130: Fix MCP `create_task` silently dropping `links`. The tool accepted a `links` parameter but the input schema had no such field, so the key was stripped and the task was created unlinked while reporting success. `create_task` now accepts `links` with the same merge semantics `update_task` has: every listed pair is added, `parent` folds into the same union, and each pair is validated through the shared link rule, so a dangling target or a second parent is refused and nothing is created.

## 0.19.4

### Patch Changes

- 1bb7ecc: Pin the baseline projection contract and fail loudly on malformed baselines

  - New single source of truth `core/baseline-projection.ts`: `projectPageSnapshot` / `projectElementSnapshot` keep exactly the fields verify and the query tools read (`after`, `selector`, `tag`, `childCount`, `childSignature`, `text`, `dataAttrs`, `position` per page element, plus the structural envelope; the full `DomSnapshot` field set minus `xpath`/`parentSnippet`/`scrollPosition` per element baseline), and document the deliberately dropped fields (`baseline`, `parentKey`, `classes`, inner `key`) with reasons
  - `computeDiff` and the `page-diff` query functions now take the projected (minimal-read) shapes, so a future read of a dropped field fails the type-check instead of silently breaking projected baselines
  - `verify` and the verify query tools validate baseline artifacts at the boundary: a projected baseline (droppables absent by design) parses cleanly, while a present-but-malformed artifact throws `E_BASELINE_MALFORMED` (or `E_BASELINE_TRUNCATED` for a capped-subset baseline) instead of degrading to undefined back-fills
  - Pinned by `tests/unit/baseline-projection.test.ts` (40 tests): exact field sets, per-consumer read coverage, and an equivalence proof — the real `computeDiff` / page-diff queries run over the real baseline pair produce identical verdicts from the full and the projected form

- 2b14ac5: `tasks --edit --set-verify` now reports the verdict it wrote, so a success line can no longer look like a dropped one

  - The human run prints the verdict outcome (`verify: pass — recorded (verified=true)`, `verify: fail — recorded (verified=false; the review gate blocks it)`, `verify: cannot — no badge (verified left absent); reason recorded in activity`)
  - The `--json` payload carries `verification: { verdict, verified, reasonRecorded }`
  - A reason that fails to record is now a refusal in human mode too (no green `✓ Task updated` ahead of the failure)

  `verified` is a tri-state flag — `true` (the agent verified the task IS correct), `false` (verified it is NOT), **absent** (not assessed, no badge) — and a `cannot` verdict deliberately writes ABSENCE, with its reason recorded as an activity comment rather than as a field. So after `--set-verify cannot --verify-reason "why"` the task file shows no verdict and no reason field, and the only place a caller could learn that both writes happened was a bare `✓ Task updated: <title>`. That silence read as a silently dropped verdict: the verdict had in fact been recorded on annotated and unannotated tasks alike. The local run now states the outcome on both surfaces, and a lost `--verify-reason` (like a lost `--comment`) fails the run with `E_COMMENT_SAVE` instead of a tick plus an exit code.

- a6a5fee: Filtered task listings no longer hide matching children, and `--next` falls back to a child claim

  A todo child of a backlog parent used to be invisible: `--status todo` dropped every matching child whose parent did not match the filter, and `--next` reported "No todo tasks found" while a todo task existed. A filtered listing (`--status`/`--type`/`--tag`/`--user`) now returns every matching task, children included, each with parent context (the relations `parent:` line now carries the parent's status, e.g. `parent: abc12345 Backlog parent [backlog]`). The unfiltered listing keeps the root-only default. `--next` still prefers the highest-priority todo root, but when no todo root is claimable it claims the highest-priority matching child and says so explicitly (human `⤷ CHILD CLAIM …` line; `childClaim: true` plus `parent: { id, title, status }` in `--json`), so a claimable task is never skipped silently.

  Deliberately revised rule: "`--next` never returns a child" is now "`--next` prefers roots and falls back to an explicitly-marked child claim when no todo root is claimable" — the owner's invisibility complaint leaves silence unacceptable, while roots-first keeps the root-as-unit-of-work invariant for the common case.

- 75e37c2: `tasks --next` no longer claims work blocked by unfinished gates

  `--next` ignored `blocks` links entirely, so once children became claimable it could hand out a todo child blocked by an unfinished gate (e.g. a decommission step blocked by an unpassed parity gate — deleting the evidence the gate needs). Only `done` satisfies a `blocks` link now: `review` counts as unfinished, and every filter-matching todo blocked by non-`done` work is skipped at claim time. The skip is always named — the human run prints a `skipped N blocked task(s)` section with each task and its blockers (`<id> <title> — blocked by <id> <title> [status]`), and `--json` carries the same list as `blocked`. When every remaining candidate is blocked, nothing is claimed and the report reads `All remaining todo tasks are blocked (N) — nothing claimed`, with `task: null, allBlocked: true` in `--json`, so "all work is blocked" is distinguishable from "no work".

- 220f37f: Compress text artifacts before upload so the server stores them verbatim

  Push (`uploadTaskFiles`) now brotli-compresses eligible text attachments
  (md, html, non-baseline json, txt, csv) at quality 5 via `node:zlib` before
  uploading, declaring the payload form per file with the `x-content-encoding:
br` header. The server stores verified uploads verbatim as the at-rest form
  — one encode total, zero server CPU. Images and `baseline-*.json` travel raw
  with no header, and inputs that do not shrink stay plain, so pulls and older
  clients are unaffected.

- bf3c1dc: Fix `tasks --edit --dry-run` with `--report-file` mutating before validation fails

  - ✨ `--dry-run` with `--report-file` is now a true dry run: zero uploads, zero file moves
  - ✨ A review run that fails validation (e.g. missing `--comment`) no longer uploads or deletes the report first

  The `--report-file` upload used to run before the review gate, so a refused
  run had already saved the attachment and deleted the source file — and
  `--dry-run` mutated too. The path is now validate (read-only, keeps its
  `E_NOT_FOUND` / `E_USAGE` precedence), then gate (which accepts the carried
  report for gate 5), then upload — skipped entirely under `--dry-run`. The
  source file is still consumed (moved, not copied) on a real successful run;
  copy it yourself first if it must keep living in `docs/`.

- f53e25b: Document the Research-verdict refusal where the flags are documented

  A verdict on a `type:"Research"` task has been refused since 0.18.0 — the review
  gate, the CLI's standalone `--set-verify` check, and the MCP `setVerify` path
  all return `RESEARCH_VERIFY_NOT_ALLOWED` — but the README said so only in the
  MCP section, so a reader of the `--set-verify` flag docs learned three verdict
  forms with no mention of the one type that takes none of them. The flag docs
  now carry the warning directly, and a doc test pins both its position (the
  line after the last `--set-verify` flag) and the code it names to
  `RESEARCH_VERIFY_NOT_ALLOWED_REFUSAL`, so the documented claim cannot drift
  from the CLI.

  Regression tests pin the rule at the write boundary rather than at the gate:
  all three verdict forms on a Research task exit non-zero AND leave the task
  byte-identical (no verdict, no status change, no `cannot` reason comment), the
  review transition still refuses on the verdict before the missing-report gate,
  and Bug/Feature tasks still take `pass`, `fail` and `cannot`.

- cb1daf3: Review auto-commit no longer misses unstaged task files, and `--children` with a task ID is a usage error

  Two outputs that misled callers now behave:

  - `tasks --edit <id> --set-status review --commit-message "..."` stages the
    task's own file (and its attachments directory) itself before committing,
    so the usual case — status and comment just saved, nothing staged —
    commits instead of printing "Task WAS updated ... but the commit did NOT
    happen" with exit 0. Untracked new task files are staged the same way; a
    record that is already fully committed links the current HEAD instead of
    failing. Genuine git failures (not a repository, git errors) still report
    `GIT_COMMIT_FAILED` without implying success.
  - `tasks --children <task-id>` no longer prints "No tasks found" with exit
    0 (the id was parsed as the `[dir]` positional, so the CLI listed an
    empty non-store). It is now an explicit `E_USAGE` error naming
    `--children` and pointing at `tasks --get <id>`; `--children --help`
    teaches the same.

- 174054d: Fix `tasks --edit --dry-run` mutating the online board in SaaS mode

  - `--dry-run` in online (SaaS) mode no longer PATCHes the backend — it prints the same preview shape as the local path and returns before any remote write ✨

  The `editMode === "saas"` branch called `updateSaasTask` (and `addSaasComment`
  when `--comment` was passed) with no dry-run guard — the local dry-run preview
  sits after that branch, so it never protected it. A dry run now returns before
  either remote call, keeping only the read-only `fetchSaasTask` conflict check,
  and emits the same preview shape the local path uses (`payload:
{ dryRun: true, ... }` under `--json`; a `[dry-run] Would update task:` line in
  human mode).

- 98e2e9d: Fix `tasks --edit --set-verify` being silently dropped in SaaS (online) mode

  - SaaS edits now send the verification verdict (`verified: true/false/null`)

  The `editMode === "saas"` branch built its PATCH from status/title/description/branchName only and never read `--set-verify`, so an attestation submitted in online mode reported success while nothing was stored. The PATCH now carries the same tri-state mapping the local path uses (pass → `true`, fail → `false`, cannot/claim → `null`), the `--dry-run` preview shows it, and a `cannot` reason is recorded as a SaaS comment (mirroring the local system-comment) with the caller told plainly it landed as a comment, not a field.

- 831c3ac: Make verify and task output self-documenting for agents without loaded skills

  Guidance that lives only in skills reaches only agents that load them: a
  run printed its evidence-explorer sub-commands and the agent still
  hand-parsed the evidence JSON, and another agent assumed
  `tasks --get --json` does not exist when it does. The tools now teach their
  own correct use, in imperative form, where the agent's eyes already are.

  - `vibeflow verify` post-run output: the explorer block is now an explicit
    instruction ("Before reading evidence files by hand, explore them with:")
    directly after the evidence file list, with the STATIC-capture caveat
    (hover/focus/behavior still needs a live headless-Playwright check).
  - `tasks --get` agent-instructions boilerplate: the Details line notes
    `--json` for machine-readable output, and a new Evidence line sends agents
    to the explorer sub-commands instead of hand-parsing evidence JSON.
  - `vibeflow verify --help`: the command description names the explorer
    sub-commands and the STATIC-capture scope.

- 522d3e5: `vibeflow verify` records WHICH build it measured

  A served-build fingerprint (sha256 of the served page's inlined bundle + CSS, or
  its content-hashed asset URLs, plus its version stamp) is printed next to the
  evidence paths and stored in `verify-after.json` / `baseline.json` / the
  `--json` result. A board still serving an old bundle no longer looks exactly
  like a board serving the build under test.

- ad5d9b4: Replace lossy-JPEG-everything image ingest with the measured image matrix

  Uploads and pastes no longer transcode every image to lossy JPEG. A shared,
  dependency-injected transform module (`@vibeflow-tools/ui/kanban`, browser-safe
  core + one `@jsquash` wasm path for every runtime, pure JS/wasm only — no
  native dependencies) implements the policy: PNG/BMP/TIFF of any size become
  lossless WebP, images wider than 1920px are resized to width 1920 with WebP
  q80, narrow JPEGs are kept with only their metadata stripped (byte-level
  APP/COM drop, no re-encode), and GIF/SVG pass through untouched. Stored files
  always carry their true extension (`.webp`/`.jpg`/`.png`), and JPEG input
  never takes the lossless-WebP branch. The wasm binaries load lazily from the
  CLI server on first transform, so the overlay and board bundles stay small;
  where no codec is reachable the original bytes are kept with a matching
  extension instead of failing.

  - Images stop being squeezed into lossy JPEG: screenshots, uploads and pastes
    transcode to lossless WebP (bit-exact), and anything wider than 1920px is
    downscaled to 1920 at q80 — smaller files for storage and for agent image
    tokens. Pure wasm, no native dependencies: it works on every machine out of
    the box.

- da40bcc: Remove the "live" connection pill from the kanban board header

  The header no longer shows the green live-status pill next to the project
  name. The board still reconnects automatically in the background; only the
  badge itself is gone, leaving a cleaner header.

- aaa9c3d: Fix WebSocket broadcast starvation: a per-socket send failure (e.g. a client that just disconnected) no longer aborts the broadcast loop or escapes into the mutation handler as a spurious "Failed to broadcast task event" warning. Each socket send is guarded individually so one dead client can never prevent the remaining clients from receiving the event.
- 0c9e906: Apply the image matrix to verify screenshots at capture time

  `vibeflow verify` no longer writes the raw Playwright PNG. The screenshot
  bytes run through the shared T1 pipeline (`transformImageBytes`, pure
  JS/wasm — no sharp, no new deps) before storage: viewports wider than
  1920px resize to width 1920 with WebP q80, narrower screenshots transcode
  to lossless WebP. The file is stored under its true extension
  (`verify-screenshot.webp`, with a raw-PNG fallback keeping `.png` when the
  transform fails) and `SYSTEM_FILE_NAMES` recognizes the new `.webp` name —
  alongside the legacy `.png` — so the evidence `system` flag semantics are
  unchanged.

## 0.19.3

### Patch Changes

- e8120d6: Refresh the package description shown on npm and in the MCP registry listing.
- 27824d3: Update the bundled MCP SDK to fix an OAuth issue where the client could send credentials to an authorization server chosen by the MCP server.

## 0.19.2

### Patch Changes

- 7f8d0c8: feat(cli): coarse status transitions and serve mode breakdown in `command_run` analytics

  Two instrumentation gaps in the CLI's PostHog `command_run` event:

  - `tasks --edit` fires for every mutation but only captured the subcommand
    string, so status transitions (created → in-progress → review → done) were
    indistinguishable in the data. Edit events now carry a coarse
    `from_status` / `to_status` pair — both enum-bounded
    (`backlog | todo | in-progress | review | done`), resolved locally, and
    omitted when the target task cannot be read, so no transition is ever
    fabricated. No task ids, titles, or paths are included.
  - `serve` had no mode breakdown, making its usage unanalyzable. Serve events
    now emit `subcommand`: `api` (API-only task server, no target) or
    `prototype` (an HTML target was given). The target path itself never
    reaches analytics.

  README telemetry docs updated to document the collected property set, with
  regression tests pinning the exact payloads.

- f12d24c: description grows 6→24 rows with preview mirroring the same rows, and the details panel can be resized up to 100% of the viewport

  The description edit textarea rests at 6 rows and auto-extends up to 24 rows
  (doubled from 12); the preview box mirrors that row range (min 6 / max 24,
  converted with its own typography) instead of the fixed 80/220px box, so both
  modes show the same number of lines. The panel's manual resize clamp is lifted
  from 860px to the viewport width (min 360px kept; saved widths load clamped to
  the viewport). Panel and field widths never change with content.

- b7e985b: Task details can open fullscreen, persisted as a global preference

  The detail-panel header gains a fullscreen toggle (expand/restore) next to the
  close button, mirrored by an "Open task details fullscreen" checkbox in the
  settings Board tab. The `panelFullscreen` flag persists through the existing
  settings round-trip (CLI settings JSON allowlist; web tRPC blob needs no
  backend change) and applies to every opened task on both surfaces. Fullscreen
  renders as a fixed viewport overlay class so the saved `panelWidth` is
  preserved verbatim for an exact restore; the resize handle hides while
  fullscreen and Escape/X still close the panel.

- 4835d8f: Hide the sync and auth CLI surfaces (`push` and `auth`) while keeping them functional

  `vibeflow push` and `vibeflow auth` (like `login`, `logout` and `status`
  before them) are now hidden from `--help` and from all user-facing docs, but
  both commands still work exactly as before. The `push_tasks` MCP tool is
  removed — the manifest holds 12 tools — and `push` is classified in
  `intentionallyNotExposed.commands`, since the operation stays available via the
  hidden CLI command. No behaviour changes: the push operation, its flags and
  its tests of the underlying sync are untouched.

- 65595cb: fix(ui): stop the DetailPanel title autofocus from stealing focus, and add test hooks

  The detail panel focused its title input from a bare `setTimeout(…, 50)` inside an effect
  keyed on `[open, task?.id, tab]`, so it fired on every task _and_ tab change, unconditionally.
  Two real bugs followed:

  - Open a task and click the Tags input, and 50 ms later focus jumped back to the title —
    mid-click, mid-typing.
  - Worse, whatever was typing then delivered its characters to the title. In the e2e suite
    this silently renamed tasks ("Tag Test Task" → "Tag Test Taskmy-new-tag") roughly one run in
    three, and persisted the rename. The autofocus now skips whenever focus already sits on a
    control inside the panel, so the panel still focuses the title on open but never takes focus
    away from a user.

  Covered by a new regression guard,
  `packages/ui/src/kanban/components/__tests__/DetailPanel.title-focus.test.tsx`.

  Also adds the stable test hooks the parent-links e2e spec was already written against but which
  did not exist: `data-role="task-card"`, `data-role="relation-group-rows"`, `data-role="detail-panel"`,
  `data-role="child-count"`, and `data-child-chip` on the card's child chip. Tag pills gain
  `data-testid="tag-pill"` / `data-tag="<tag>"`, because a text lookup for a tag is ambiguous — the
  same string appears in the pill, on the card, and inside the "task saved" toast.

  `vibeflow status` no longer exits 0 when it cannot reach the backend, and no longer reports
  "Could not reach backend" for the two cases that are not network failures (a revoked token,
  and a request that never had a board selected). A new `--json` flag emits the standard envelope
  for scripts. `status` is now classified as intentionally-unexposed MCP surface, since the flag
  has no MCP counterpart.

- 0863a04: stop showing the "new" badge for tasks you created yourself

  Core `createTask` now seeds `openedBy` with the creating user — the same id
  the board injects as `window.__VIBEFLOW_USER__` (`getCurrentUserId()`), and
  the same one `markTaskOpened` records. No create surface (CLI `--add`,
  `POST /api/tasks`, MCP `create_task`) passed `openedBy`,
  and the unread dot is `!openedBy.includes(currentUserId)`, so every task you
  added showed as unread to you. Tasks created by someone else still show the
  dot until you open them.

- 1b1f04a: fix(cli): stop the device login flow opening a browser when nobody is there to use it

  The login flow shelled out to the `open` package unconditionally, which on Linux means
  `xdg-open` and a real browser tab. In CI, in scripts and in automated test runs
  that produced surprise tabs at `…/cli/verify?code=…` on the developer's desktop —
  tabs nobody asked for, pointing at a throwaway instance. `BROWSER=true` does not
  prevent it; `open` ignores `BROWSER` on Linux.

  The browser is now opened only when the process has a TTY and
  `VIBEFLOW_NO_BROWSER` is not set. The verification URL is printed either way, so
  nothing is lost — the flow is fully usable by copy-paste.

- 6bebeb4: Overlay task forms: paste-to-attach screenshots again. Pasting an image into the floating popover or the add-task modal buffers a quiet thumbnail chip (32px preview, filename, × to remove) and uploads it as a task file on save; other file kinds attach as-is. Plain-text paste is never intercepted.
- 51e26cf: test(cli): pin the review-gate whitespace guards, the board task summary and the multi-tag filter

  No behaviour change — three coverage gaps surfaced by a test-quality review:

  - `tests/unit/review-gate.test.ts` gains whitespace-only fixtures for the three
    `.trim()` gates — `--commit-message "   "`, `--branch "   "` and
    `--set-verify cannot --verify-reason "   "` — each with a positive control
    proving the gate is value-sensitive. No fixture before this passed a
    whitespace-only value, so dropping a `.trim()` was invisible to the suite and
    would have let `--commit-message "   "` reach git.
  - New `tests/unit/client/kanban-summary-filter.test.tsx` asserts the rendered
    board-header summary (`2 open · 1 in-progress · 1 in review`, and
    `1 of 3 tasks` for a case-insensitive search — uppercase input included), and
    that a multi-tag filter is an AND: `filterState.tags.every(...)` → `some` is
    a silent AND→OR inversion of the filter that previously survived.

- de435d2: comment send button arrow now points up (message flows out of the composer) instead of left, matching modern send-button convention
- dde8400: fix(cli): clamp auth-state age at 0 so clock jitter can't render "-1m"

  `listAuthStateFiles` computed `ageMs = Date.now() - stat.mtimeMs` and floored it
  per unit. When an auth-state file's mtime sat even 1 ms ahead of `Date.now()`
  (NTP settling after reboot), `Math.floor(-0.000016)` became `-1` and the age
  string rendered as `"-1m"`, failing the `\d+[mhd]` format and tripping
  `tests/unit/commands/auth.test.ts > reports age correctly` intermittently in the
  pre-push hook. The age is now clamped at the source — `Math.max(0, ...)` — so
  the minutes, hours and days branches all derive from a non-negative delta and an
  age can never go below `0m`. Regression test seeds an auth-state file with an
  mtime 5 s in the future and asserts `age === "0m"`.

- a894dde: fix(cli, ui): engine-written files carry an explicit system flag instead of name matching

  `TaskFileRef` / `FileInfo` / `FileEntry` gain an optional `system?: boolean`,
  stamped at write time: `saveFile()` accepts `{ system: true }`, and all
  engine writers pass it (verify evidence via `storeEvidence()` plus the
  page-diff back-fill, and both server baseline routes). User uploads (UI
  upload route, overlay paste, MCP `attachFile()`, `--report-file`) default
  to unflagged. The kanban `FilesList` groups by `f.system === true`, so the
  old `baseline-*.json` regex and the dead `{taskId}.png` matcher are gone,
  and the SYSTEM caption now states the timing accurately (baselines at
  annotation time, verify evidence re-captured on every run).

  Pre-flag boards migrate lazily: the existing `migrateLegacyLinkedRefs` hook
  (which already runs on every `saveFile`/`deleteFile`) backfills `system: true`
  onto the 11 known engine filenames — the single remaining place names are
  matched — and the existing `migrateAllLegacyLinkedRefs` sweep (now also run
  once at server startup) covers untouched tasks. The backfill is idempotent
  and never clears a flag.

- 74f1281: fix(cli): stop the test suite from leaking telemetry to production PostHog

  The CLI test suite ran with telemetry enabled by default: `isTelemetryEnabled()`
  only opted out via `VIBEFLOW_TELEMETRY=0`, and only 8 of ~150 test files set it.
  E2E tests that spawn the CLI with a temp `HOME` minted a fresh `randomUUID()`
  anonymous id per run (no `~/.vibeflow/config.json` to reuse), so every test run
  fabricated new PostHog "users" — test traffic dominated the production user
  count with throwaway anonymous ids.

  Two layers now prevent the leak:

  - A shared vitest setup file (`tests/setup/disable-telemetry.ts`) sets
    `VIBEFLOW_TELEMETRY=0` and is registered via `setupFiles` in all four CLI
    vitest configs (unit, integration, e2e, playwright). Spawned CLI subprocesses
    inherit it through `process.env`.
  - `isTelemetryEnabled()` additionally refuses to enable under a test
    environment (`VITEST` set or `NODE_ENV=test`), so a future test file cannot
    leak by omission. Tests that must exercise the enabled-by-default path opt
    back in with `VIBEFLOW_TELEMETRY_ALLOW_IN_TESTS=1`.

  A regression test asserts telemetry cannot emit under vitest even with no
  opt-out env set: no client is created, no anonymous id is minted, and no
  `~/.vibeflow/config.json` is written.

- 8005e09: verification verdict is inlined with the task status in the details panel — quieter, more minimal, same tooltips

  The details panel no longer renders the verdict as a separate labelled
  "VERIFICATION" row above the tabs. The verdict now lives inside the status
  chip cluster as one quiet inline note — glyph plus a single word ("Verified"
  muted, "Verification failed" in the warning tone) — right-aligned at the
  row's right edge (`margin-left:auto` on the row, same flex parent) so the
  header reads as a single unit with the verdict hugging the right. The hover
  tooltip, aria-labels, `data-verify-state`, and the `#dp-verify-row`
  container (span first child) are unchanged.

- da59560: show the verification verdict in the activity feed, the task details, and on hover

  The panel's activity feed now flags the entries that carry a verification
  verdict: a status transition that carries the task's tri-state `verified` flag
  and lands in a verdict lane renders as `activity-verify--pass|--fail`, and the
  `**Cannot verify:**` system comment renders as `activity-verify--cannot` —
  each with a minimal left-border accent and a hover tooltip that says what the
  verdict means. Ordinary comments and verdict-less status changes stay plain
  (the lane gate stays single-sourced in `VerifyIndicator`).

  The detail panel header shows a `Verification` row with the shared
  `VerifyIndicator` glyph and label, and the glyph's hover tooltip now spells
  out who attested what ("the agent attested this task IS / is NOT implemented
  correctly") on the card, the child rows and the details pane. The
  `Cannot verify` marker regex was also corrected to match the string the CLI
  actually writes (`**Cannot verify:**` — colon inside the bold), which the
  feed's special rendering never matched before.

## 0.19.1

### Patch Changes

- 18c61cd: Fix high- and moderate-severity advisories in shipped and build dependencies,
  and remove a dependency override block that had never worked.

  `cheerio` resolves `undici` to 7.29.0, one patch below the 7.29.1 that fixes
  GHSA-w293-vg96-wgc3. `undici` is a runtime dependency, so this shipped to
  users.

  The root `package.json` carried an `overrides` block with floors for ten
  packages. pnpm v11 ignores that block entirely — every one of the ten was
  inert, verified empirically by removing the block and reinstalling: not one of
  563 resolved versions moved. Two of them were contradicted by their own
  resolution (`encoding-sniffer` resolved 0.2.1 against a stated floor of
  `^1.0.2`; `qs` resolved 6.15.1 against `>=6.15.2`), so they read as security
  controls while enforcing nothing. The block is deleted.

  Floors that still had a live advisory to clear now live in
  `pnpm-workspace.yaml`, where pnpm actually reads them:

  - `undici` >=7.29.1, `brace-expansion` above 2.1.6 and 5.0.11
  - `qs` >=6.16.0, `ip-address` >=10.7.1, `hono` >=4.13.7 — all three reached
    the published CLI as runtime dependencies via `@modelcontextprotocol/sdk`
  - `esbuild` >=0.28.1, build-time only

  `pnpm audit --audit-level=high` and `pnpm audit --prod --audit-level=high`
  both exit 0. High-severity findings go from 6 to 0; production advisories
  from 5 to 0.

  Two moderate advisories remain, deliberately: `vitest` and `@vitest/mocker`
  below 4.1.11, reachable only through `@stryker-mutator/vitest-runner`. They
  are dev-only and affect opt-in mutation testing. Clearing them requires a
  vitest 3 to 4 bump across the workspace, which is too large to carry in a
  security patch. A scoped override was tried and reverted — `vitest` is a peer
  dependency of the Stryker runner, so the override installed nothing and left
  an unmet peer, which is worse than the advisory it targeted.

## 0.19.0

### Minor Changes

- 9d9b417: Add `--relates`, `--blocks`, `--unrelates` and `--unblocks` to `vibeflow tasks --edit`, closing the last real capability gap between the CLI and MCP.

  `relates` and `blocks` links were settable **only** over MCP. The CLI could set or clear a parent and nothing else, so a user working in the terminal could not express a relationship the MCP surface supported. All four flags are repeatable, accept a full id or a prefix, and route through the same `buildAddLinks` / `buildRemoveLinks` helpers that `update_task`'s `addLinks` / `removeLinks` use — so the two surfaces produce identical results by construction, not by coincidence.

  Every flag is additive and surgical: naming one link never touches another. That is the whole guarantee `--set-parent` already gave, now extended to the other two link types.

  ```bash
  # add, keeping the parent and everything else intact
  vibeflow tasks --edit <id> --relates <other> --blocks <other>

  # remove exactly one, leaving the rest alone
  vibeflow tasks --edit <id> --unrelates <other>
  ```

  Re-adding an existing link is a no-op, and an unknown target is refused `TASK_NOT_FOUND` without writing.

  The replace-semantics `links` field stays MCP-only on purpose: every CLI flag here preserves links it does not name, and a human should not be handed a flag that deletes what it omits.

  ### Parity quality gate

  Adds two gates that close the loop the existing `G1` could not, plus a semantic-parity suite that compares **outcomes** rather than names.

  - **G5** — walks every MCP tool input field and fails if it maps to no CLI flag and is not classified in a new `mcpOnlyFields` export. G1 only walked the CLI; it never asked whether an MCP field corresponded to anything a CLI user can type. That blind spot is how `update_task` shipped `cliRef: ["--set-parent"]` — surgical flags — beside a destructive whole-set `links` replace, and every gate stayed green.
  - **Stale-entry guard** — `mcpOnlyFields` fails on an entry naming a field that no longer exists, and on a reason under 20 characters. An unexamined exemption reads as reviewed, which is worse than a missing one.
  - **Semantic parity** (`mcp-cli-parity.test.ts`) — drives both surfaces from identical starting state and compares the resulting links on disk: parent swap, cycle refusal, idempotence, and the CLI/MCP link flags agreeing field for field. One test deliberately **pins** the `links` divergence so it cannot regress unnoticed.

  G5 caught a real manifest bug on its first run: `attach_file`'s `cliRef` named only `--report-file`, omitting `--edit` and `--set-status`, though the real CLI form is `tasks --edit <id> --set-status review --report-file <path>`. Fixed.

  Tests: unit 1560, e2e 345 (1 pre-existing skip), `tsc --noEmit` clean.

- 1c06093: MCP `update_task`: `links` now MERGES, and `clearLinks` is the only destructive path.

  `links` used to REPLACE the whole link set — any link you omitted was deleted, with no error. That made the natural agent move, "read a task, add one link", a way to silently destroy a parent. The CLI never had this problem: `--set-parent`, `--relates` and `--blocks` are all surgical.

  The MCP surface now matches. `links` and `addLinks` both merge (re-sending a link already present is a no-op), `removeLinks` removes exactly the pairs you name, and `clearLinks: true` is the only way to remove links wholesale. `links: []` is refused with `E_USAGE` pointing at `clearLinks` rather than treated as a no-op, because under merge an empty array is almost certainly a client that still expects replace semantics — and silently doing nothing is the worst of the three possible outcomes.

  The four fields are no longer mutually exclusive. Applied in a defined order: `clearLinks`, then the merge, then `removeLinks`. Sending `links` and `addLinks` together is a union, deduped.

  This is a breaking wire change to a published tool. `ok` is unaffected, and every existing refusal (self-link, dangling target, cycle, second parent) keeps its code and wording.

  ### `vibeflow tasks --add` can now create an annotated task

  `--url`, `--selector` and `--sort-key` join `--add`. Until now an annotated task — the thing this product exists to produce — could only be created over MCP; the terminal could not express it at all.

  A bad `--url` is refused with the existing `E_USAGE` envelope before anything is written, matching how `--parent` refuses a dangling target. Passing no new flags leaves existing behaviour byte-identical. The dry-run preview shows every field the write would set.

  Also closes three `mcpOnlyFields` gaps recorded by the G5 parity gate.

  Tests: unit 1566, e2e 351 passed / 1 skipped (pre-existing), `tsc --noEmit` clean. The G5 gate now asserts `links` MERGE and fails if the description drifts back to promising replacement.

- 3280e6f: Add two MCP tools — `start_kanban` and `get_integration_guide` — so an MCP client can reach the kanban board and the overlay integration guide, which until now existed only on the CLI and HTTP surfaces.

  `start_kanban` starts the board server and returns the instruction block the CLI prints: the kanban URL, the localhost URL when bound to `0.0.0.0`, the agent prompt, and the integration guide. It is a singleton — a second call returns the instance the first started rather than fighting it for the port (which is what backs its `idempotentHint`), and concurrent calls coalesce on the in-flight bind. A port already held by another process is a clean `KANBAN_PORT_IN_USE` refusal, not a raw stack. It defaults to port 3700, matching `vibeflow serve`, and accepts `port`, `host`, and `dryRun`.

  `get_integration_guide` returns the overlay/bookmarklet instructions and works whether or not the server is running: live URLs from the running instance, or the default port plus an explicit "not running, call `start_kanban` first" signal. Read-only.

  Three changes underneath:

  **One guide builder.** The startup guide was spelled out inline in two `console.log` blocks in `server.ts`, a third time as HTML on `/inject`, and a fourth time in the `vibeflow kanban` command. It is now built once in `server/startup-guide.ts` and derived everywhere. Human-facing output is byte-identical — verified by capturing all 8 startup modes (local, LAN-dual, no-Ctrl-C, online, online-dual, and both HTML-target modes) plus 3 `/inject` page renderings before and after the refactor and diffing them.

  **stdout suppression for programmatic callers.** Under the MCP stdio transport stdout _is_ the JSON-RPC channel, so `serve()`'s guide would have corrupted the protocol stream. `ServeOptions.quiet` suppresses it and the guide is read from `ServeInstance.guide` instead — the same hazard and the same precedent as `announceProjectRoot` in `src/index.ts`. The human CLI path is untouched.

  **A pre-existing `serve()` bug, fixed.** A port collision did not reject the promise `serve()` returns: `WebSocketServer({ server })` re-emits the HTTP server's `error` event on itself, and an EventEmitter `error` with no listener throws — so the caller hung forever instead of learning the port was taken. `createBaseServer()` now installs a `wss.on("error")` handler, which is what makes the `KANBAN_PORT_INUSE` refusal possible at all.

### Patch Changes

- 11cc93f: Make "drop after this card" reachable again on the Kanban board.

  While a drag is active every childless card renders the dashed **Drop to add as
  first child** slot inside its `<article>`, and `classifyForDropIntent` measured
  that whole article. The article rect therefore included the slot, which pushed
  the 'after' band off the card and onto the slot itself: the bottom band began
  _below_ the card content, so aiming at the lower part of a hovered card always
  resolved to make-child. Measured on a real board, a card's article spanned
  250–334px with the 'after' band starting at y>302 — while the slot occupied
  305–329. There was no 'drop after' gesture to aim at; the only reachable
  outcomes were "before" (top band) and "make child".

  Classification now runs against the card's **content** rect — the article minus
  the drop slot — so the bands stay on the card: the top band, the centre
  make-child zone and the bottom 'after' band are all reachable, including on
  short cards. A cursor on the slot itself stays centre/make-child, which is what
  the slot is for. A drag with no slot rendered classifies exactly as before, and
  the make-child pill keeps its existing behaviour (only a cursor that has left
  the card pins to centre).

  Fixes the classification only — the slot still occupies layout while a drag is
  active, so cards below the drag source still shift down slightly. Covered by
  `classify-for-drop-intent.test.ts`, a `KanbanBoard.dnd` case that drives a real
  drop with the slot mounted, and a new `dnd-all-surfaces` "Surface 5" browser
  test that drags onto a card's bottom band and asserts a reorder (it linked a
  parent before this fix).

- 2cbbd38: Add `addLinks` / `removeLinks` to `update_task`, so changing links no longer
  requires a destructive whole-set replace.

  `links` keeps its replace semantics (HTTP PATCH parity) — the array becomes the
  full link set, an empty array clears everything, and **any link you omit is
  deleted**. Omitting the field leaves links untouched. That made the only way to
  add one link an easy way to destroy another: adding a `blocks` link to a task
  that had a `parent` silently detached the task from its parent, with no error.
  `addLinks` (merge, idempotent, preserves everything it does not name) and
  `removeLinks` (removes exactly the named `taskId`+`type` pairs) mirror the
  CLI's surgical `--set-parent` / `--no-parent`, which never dropped unrelated
  links. `links` combined with either is refused `E_USAGE` rather than guessed.
  `relates` and `blocks` remain reachable on both surfaces.

  Surface an error-class notice at the top level. A task transition whose git
  auto-commit fails still answers `ok:true`, correctly — the task file was
  written and the status really changed; only the commit did not. But `notices`
  is where that failure lived, and a client checking one scalar never saw it.
  `successPayload` now also emits `committed: false` when a notice is
  error-class (`GIT_COMMIT_FAILED` today; informational codes such as
  `DRY_RUN`, `GIT_COMMITTED`, `PUSH_COMPLETED` and `NOTHING_TO_PUSH` are
  excluded). Purely additive: `ok`, `notices` and every existing payload shape
  are unchanged, and the key is omitted entirely when there is nothing to report.

  `update_task`'s tool description now states the deletion hazard explicitly and
  maps `links` / `addLinks` / `removeLinks` to their CLI counterparts.

  Covered by `mcp-link-modes.test.ts` (14 cases over the real HTTP MCP
  transport, asserting on-disk links rather than the return value), plus
  `success-payload-committed.test.ts` and `task-links.test.ts`.

- 95bc9f6: Give `verify`'s page-wide path a test that actually runs, and delete the skipped twin that hid it.

  `tests/e2e/verify-page-wide.test.ts` was `describe.skip`'d and had never executed a
  single assertion: it used CJS `__dirname` under ESM, so it could not even be collected,
  and its `beforeAll` execSync'd the never-exiting `kanban` server on a hardcoded port
  before `lsof`-killing it. It also asserted against a task id nothing generates
  (`E_NOT_FOUND`), a task with no url and no selector (`E_NO_URL` / `E_NO_BASELINE`),
  and `JSON.parse`d `verify`'s stdout — which begins with the human `printResult` banner,
  so the parse could never have worked. That file is deleted, not left skipped: a skipped
  spec inside a green run is what let the gap go unnoticed.

  `tests/playwright/verify-page-wide.test.ts` replaces it with a harness that runs against
  a real board and a real chromium: a task created through the CLI (keeping the id the CLI
  really generated), annotated with a url and selector, baselined by capturing both the
  element and the page-wide snapshot in a browser and POSTing them to the server's own
  `/baseline` and `/baseline-page` endpoints. The assertions are on the evidence a real
  run produces — `verify-all-styles.json` with the card's back-filled baseline, the
  `verify-page-diff.json` that is only written when a page baseline exists, a real PNG
  screenshot — plus the page-wide query tools (`html_query` text/children/attributes,
  `style_query`, `style_diff`, `element_info`) run over that evidence. Both URL-resolution
  branches are covered: a relative `task.url` resolved through the project config's port,
  and an absolute one used verbatim, proven by pointing it at a path the board does not
  serve and watching the selector stop resolving.

  Test-only change: no runtime behaviour, no CLI output, no new dependency.

## 0.18.1

### Patch Changes

- 360ca1d: show all version changelogs jumped since last seen version in What's New modal
- 360ca1d: Add MCP e2e test suite: helpers, transport/session lifecycle, and tool happy paths.
- 360ca1d: Add unit test coverage for watch-engine diffTaskSnapshots: tests all 7 event types (new, moved-to-todo, status, comment, file, priority, description) plus edge cases (no-op, simultaneous changes, ordering). Mutation score for watch-events.ts: 93.94%.

## 0.18.0

### Minor Changes

- dda61db: **Breaking, on both surfaces: "no work available" is a success, and the MCP payload says `notices`.**

  ### An empty board is a success — and both surfaces now say so the same way

  The two surfaces disagreed about the identical situation. `vibeflow tasks --next --json` on an empty
  board printed the sentence `No todo tasks found. Nothing to work on.` to stdout and exited 0 — a
  success with no envelope, so a consumer had to match on prose. MCP's `claim_next_task` answered the
  same board with `ok:false` and `NO_TASKS_AVAILABLE`. One situation, two exit meanings.

  Both are now a success, and they answer identically:

  - `tasks --next --json` on an empty board writes `{ok:true, task:null, next_actions:[]}` to **stdout**,
    writes **nothing** to stderr, and exits **0**. The key set is the successful claim's own key set, so
    `task === null` is the branch — a claimed task is always an object.
  - A valid filter that matched no todo task (`--type Bug`, `--tag`) is the **same situation**
    and now gets the same payload on both surfaces. It was never a special case on the CLI, and it is
    not one on MCP either. (`--user` is unchanged and still refuses with `E_USAGE`: `--next` validates
    it against an author list it does not build, so it never reaches this payload at all.)
  - `claim_next_task` returns `ok` with a payload of **`null`** instead of an error envelope. A claim's
    payload is the `Task` itself, so an object means claimed and `null` means there was nothing to
    claim. The `dryRun` preview returns the same thing, so a preview cannot disagree with the real call.
  - **The `NO_TASKS_AVAILABLE` code is gone.** A filter that matched no task already reached the same
    branch as an empty board, so it was never a separate situation to report a different code for; the
    CLI has no such distinction either, and the surfaces must not grow one. A board whose only todo
    tasks are children is likewise a success, not a refusal.

  Non-`--json` output is unchanged: without `--json` the sentence and exit 0 remain exactly as before.
  This **reverses** an earlier ruling that pinned the sentence on stdout, so any consumer that was
  matching on it must read `task` instead. The stdout-purity sweep in
  `tests/e2e/tasks-json-refusals.test.ts` — under `--json`, stdout is empty or exactly one JSON
  document — now has **zero** exceptions; its named-exception list and provenance check are kept for
  the next ruling that needs them.

  ### The MCP wire field for non-fatal signals is `notices`, an array of objects

  The CLI emits `notices: [{code, message}]`. MCP called the same concept `steps`, and as a bare string
  array — `["Dry run: task would be updated"]` — so one parser could not read both: a consumer
  branching on `payload.steps[0].code` got `undefined` on one surface and a property lookup on a string
  on the other.

  - The MCP wire key is now **`notices`**, and every entry is a `{code, message}` **object**, the same
    name and the same shape the CLI uses. A notice is a non-fatal signal the caller should know about,
    discriminated by `code` — `DRY_RUN` (a preview; nothing was written), `GIT_COMMIT_FAILED` (the task
    was written, the commit did not happen) and `GIT_COMMITTED` (informational: the commit **succeeded**,
    `message` is the sha) — so `notices` is not a synonym for "partial success". The CLI deliberately
    says nothing when a commit succeeds; the MCP tool always says which happened, because there the
    notice is the only signal at all.
  - Every dry-run preview is converted, so none of them emits a bare string: `create_task`, `update_task`,
    `claim_next_task`, `add_comment`, `attach_file`, `verify_task` each carry
    `{code:"DRY_RUN", message:"Task would be updated"}` (or the matching phrase), and `push_tasks`
    carries its own `notices` array. The review auto-commit report now speaks the CLI's vocabulary —
    `GIT_COMMITTED` / `GIT_COMMIT_FAILED`, the codes the CLI already puts on `notices[].code` for that
    exact situation.
  - The `steps` key no longer appears on this surface at any depth, including nested inside the
    `push_tasks` payload, where a second `steps` string array used to hide.
  - `OperationResult.steps` in `core/operations.ts` keeps its name — only the key that reaches a client
    changed.
  - The online board's `warning` passthrough is **not** part of this and is unchanged: it is a
    server-provided **string** on the SaaS `--edit` payload, and it still does.

  `minor`, not `major`, following this repo's 0.x convention: both are breaking reshapes of a
  documented payload, and `minor` is what the earlier breaking `--json` reshape shipped as.

- 937ce20: **Breaking for `--json` consumers:** every success payload now uses a single `ok` discriminant.

  - `tasks --json` returns `{ok:true, tasks:[…], hiddenChildren}` (was a bare array).
  - `tasks --get --json` returns `{ok:true, task:{…}}` (was a flat object).
  - `tasks --add|edit|next|commit --json` return `{ok:true, task:{…}, next_actions:[…], …}` (was `success:true`, now `ok:true`).
  - Dry-run payloads (`--dry-run`) and `--reindex-sort-keys` payloads carry `ok:true` as their first key; reindex's `success` field became `reindexVerified`.
  - Failures stay `{ok:false, error:{code, message, retryable, suggestion}}` on **stderr** with a non-zero exit, written by the same single envelope writer as success. Under `--json` stdout contains only the envelope — human notices are suppressed (or, for a failed `--comment` save, reported as `E_COMMENT_SAVE` on stderr).

  Every existing payload field is preserved inside the new envelope — including the list's `hiddenChildren` metadata, which is now machine-readable too. Human (non-`--json`) output is unchanged. This is a breaking reshape, hence `minor` (0.x semver): consumers that parsed the bare array or flat object must read `.tasks` / `.task` and check `.ok` first.

- 4445f47: Every `--json` refusal now carries its error code, and a non-fatal signal is a notice.

  **Refusals.** Re-deriving the `process.exitCode` sites in `src/index.ts` found 32 that printed chalk
  prose and never consulted `opts.json`, so a machine consumer saw empty stdout, no code and nothing to
  branch on. All of them now write the standard `{ok:false, error:{code, message, retryable,
suggestion?}}` envelope to **stderr** with stdout left clean, and `tests/e2e/tasks-json-refusals.test.ts`
  asserts exit code, empty stdout and the assigned code for each path (the code, not just the shape).
  Human output is unchanged. `buildSetParentLinks` now returns the code it refused with, so the parent-link
  refusals no longer re-derive one from the human reason string.

  One new code: **`REINDEX_WRITE_FAILED`**. `--reindex-sort-keys` decided its whole outcome from the
  post-assert alone, on the assumption that a planned re-keying always lands. It does not —
  `writeSortKeyMinimal` can compute a patch and then decline to write it (a task file with neither a
  `sortKey` nor an `updated` field has nothing to edit in place), and the suite's own fixture hit that
  path. So a run that wrote NONE of its planned keys claimed `ok:true` and exit 0 while nothing had been
  written. It is now a refusal with a non-zero exit and no manifest. A run that wrote AT LEAST ONE key
  keeps `ok:true` and exit 0 with the `REINDEX_INCOMPLETE` notice, which is what that notice was always
  for.

  **Non-fatal signals.** A refusal is for "nothing happened"; a notice is for "this call did not fail,
  but here is something you must know", discriminated by `code` — so a notice is _not_ a synonym for
  partial success. The auto-commit that follows a review transition and the
  `--reindex-sort-keys` post-assert now keep `ok:true` and **exit 0**, and the success payload gains an
  optional **`notices` array** of `{code, message}` — `GIT_COMMIT_FAILED`, `REINDEX_INCOMPLETE`,
  `SET_STATUS_DONE`, `RESEARCH_NO_IMPLEMENT`, `ALREADY_IN_PROGRESS`. The key is absent on a clean run.
  (The MCP surface puts the informational `GIT_COMMITTED` — a commit that _succeeded_, with its sha — on
  the same key, which is the clearest proof that `notices` is not only about things going wrong.)

  **`notices`, not `warning`.** The notice field was first emitted as `warning` (a bare object) and
  `warnings` (an array, when there was more than one) — a singular/plural switch a consumer had to
  handle, and a name that collided with the online board's own `warning`, which is a **string** the
  server sends. The local field is now always the array `notices`, so the switch is gone and the two
  names cannot be confused: `warning` remains the server's passthrough string on the SaaS `--edit`
  payload, and `notices` is this CLI's structured, always-an-array field. A consumer branching on
  `.warning.code` on the SaaS path was reading `undefined` from a string.

  **stdout is now parseable on every `--json` path but the one recorded exception.** Four pre-existing paths wrote prose to stdout
  outside an envelope — the `--set-status done` warning, the Research and already-in-progress warnings,
  the `--commit` auto-push lines (printed _after_ the envelope, as trailing garbage), and a lost
  `--verify-reason` — so `JSON.parse(stdout)` could fail on a successful run. A fifth was found by the
  new sweep: `tasks --edit --json` with no task id and nothing to edit printed 750+ bytes of
  "LLM Usage Instructions" and exited 0. That path is now the `E_USAGE` refusal it always was (an
  impossible flag combination); the help block itself is unchanged in human mode. The only remaining
  exception is `tasks --next --json` on an empty board, which prints a sentence and exits 0 by a
  decision recorded in three e2e tests — documented as a bullet in the README, not as a footnote.

  **`--json` stopped suppressing the auto-push, which is the opposite bug.** The stdout guard above was
  first written as `settings.autoPush && !result.linkedExisting && !opts.json` — a condition on the
  `tryAutoPush` CALL, not on the `console.log` calls around it — so `tasks --commit --json` quietly
  stopped pushing. Stdout was still clean, which is exactly why nothing noticed. `--json` now suppresses
  the auto-push's progress lines only; the push runs in both modes, its outcome rides the payload as
  `autoPush: {attempted, ok, error?}`, and two e2e tests assert the OUTCOME (a real remote receives the
  commit; a real failure comes back in the payload) rather than the absence of prose. `git push` does not
  confine its chatter to stderr — `--set-upstream` prints "Branch 'x' set up to track 'origin/x'." on
  STDOUT — so under `--json` git's own output is captured instead of inherited, and its reason is folded
  into the reported error. Human mode still watches the push.

  **A lost `--verify-reason` is lost task data.** `--set-verify cannot --verify-reason "…"` records the
  reason as a system comment. When that write failed, the CLI printed a yellow line to stdout, set no
  exit code and reported nothing — an explicitly requested piece of task data, silently gone. It is
  now the same `E_COMMENT_SAVE` refusal as a lost `--comment` (one code, one meaning), with a suggestion
  naming the remedy, and the human line is human-mode only.

  **`E_USAGE` means one thing again.** Both `--commit` git failures — the one that reports
  `{ok:false}` and the one that throws — used to answer `E_USAGE` while exiting with a different code
  than every other `E_USAGE` site. Both now answer **`GIT_COMMIT_FAILED`**: in `error.code` it means
  nothing was committed, in `notices[].code` it means the task was written and only the commit did not
  happen. `E_USAGE` is again only a bad flag value or an impossible combination.

  **A rejected session is no longer "the backend is down".** SaaS mode is selected _because_ a token
  file exists, so the client's literal `NOT_AUTHENTICATED` (returned when there is no token at all) is
  the rare case; what really happens is an expired or revoked token rejected with HTTP 401/403, which
  was labelled `E_BACKEND_UNAVAILABLE` — "unreachable, maybe retry". 401/403 now map to
  `E_NOT_AUTHENTICATED`, `retryable: false`, with a suggestion naming `vibeflow login`.
  `NETWORK_ERROR` still maps to `E_BACKEND_UNAVAILABLE` retryable. The mapping moved out of
  `src/index.ts` into `src/saas/failure.ts` so it is a pure function the unit tests can reach; until
  now every path to it needed a live online board, which is why it shipped untested.

  **Coverage that means something.** The e2e suite spawns the CLI as a child process, which v8 coverage
  does not follow, so `src/index.ts` was measured at ~10% while the e2e suite ran hundreds of
  invocations through it — new branches looked untested in the report while being pinned by dozens of
  assertions. `test:coverage:e2e` merges the child's counters with the unit counters: it builds a
  sourcemapped, unminified CLI (the shipped bundle is minified and its maps are deleted, so it cannot be
  attributed back to `src/**`), runs the e2e suite against it under `NODE_V8_COVERAGE`, remaps through
  the source map, and merges **by source position** into `coverage/merged/`. `src/index.ts` lines go
  15.94% → 30.01% (546/3425 → 1028/3425), branches 17.70% → 40.33%, functions 23.07% → 31.34%.
  `test:coverage` is unchanged.
  No dependency was added: the merge toolchain is already a transitive dependency of
  `@vitest/coverage-v8`.

  **…and the merge refuses to report a number it cannot stand behind.** A join of ONE side is still a
  join as far as the report is concerned: every line of the merge is arithmetic over "whatever maps
  arrived", so a missing e2e side produced a "merged" number that was really the unit-only number —
  the same dishonesty the tooling was added to remove, wearing a "merged" column heading. The only hard
  guard keyed on the UNION of both maps, so it could never fire while the unit pass measured
  `src/index.ts`. `test:coverage:e2e` now exits non-zero, with an actionable message, when the e2e side
  is missing or empty, when the subject is present in one map and absent from the other (a path-spelling
  mismatch splits one file into two one-sided entries; the near miss is named), and when the e2e side
  covers nothing in the file it exists to measure. One-sided files AWAY from `src/index.ts` are normal
  (the browser bundles are not in the CLI bundle), so those are counted and reported rather than
  refused. The checks live in `scripts/merge-coverage-guards.mjs` so the unit suite can reach them, and
  `tests/unit/scripts/merge-coverage.test.ts` feeds the script a deliberately incomplete pair and
  asserts it refuses.

  **Tests.** A stdout-purity sweep asserts, for a table of `--json` invocations, that stdout is either
  empty or exactly one JSON document — the guard for the whole class, including the two sites the
  deep review did not find. The non-zero-exit guard
  (`tests/unit/json-refusal-guard.test.ts`) keeps its one allowlisted exception
  (`reportProjectRootFailure`, whose only callers `serve`/`kanban`/`mcp` define no `--json`) and its
  docstring now states its six named blind spots honestly, three of them exercised as tests.

  **Breaking:** the auto-commit-failed path exits 0 instead of 1. It signalled a failure for work that
  had already landed, which told a consumer to retry an edit that applied. Scripts that chained
  `tasks --edit … && git push` will no longer stop there; both modes now say why in the notice. The local
  notice field is `notices` (an array), not `warning`. `tasks --edit --json` with no id and nothing to
  edit exits 2 (`E_USAGE`) instead of 0.

  Also fixed on the way: `commitTaskPaths`/`commitTaskChanges` let git write to the CLI's own stderr,
  putting a git usage dump in front of the envelope; git's stderr is now captured and folded into the
  error message, so stderr parses as JSON.

  **Why `minor` and not `patch`.** The CLI is published, so the payload and exit-code changes below are
  breaking for real consumers: the `warning`/`warnings` field is now `notices` (always an array), the
  auto-commit-failed path exits 0 instead of 1, and `tasks --edit --json` with no id and nothing to
  edit exits 2. A `patch` label beside a "Breaking:" paragraph is a lie in the release notes, so this
  is `minor` — the same level as the earlier breaking `--json` reshape, per this repo's 0.x convention.

- 9dcb6df: Add a read-only MCP `get_project` tool (10 → 11 tools).

  An agent can now ask what project the server is attached to before touching anything: the tool returns the resolved absolute root, project name, current git branch and mode (`local`/`saas`). It takes no input — the root is resolved once at server startup and is never a per-call parameter, so the tool can only _discover_ the project the server already runs in, never retarget it. Annotations: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.

  Mapping: `cliRef` points at the hidden `vibeflow status` command (no options, hence `flags: []`), whose local-mode output now prints the resolved project root and git branch alongside the task statistics, so the CLI surface actually shows what the tool returns.

- 314111c: **The MCP server is stable as of this release.** It was marked experimental in 0.12.0; the warnings
  that described it that way are gone, and the CLI help, the JSON-RPC error envelope and the tool
  manifests all describe a supported surface.

  What the release actually delivers on that promise, beyond the bug fixes listed alongside it:

  - **One project root per server, resolved and announced at startup.** The stdio transport requires
    `--project <dir>` — the spawn cwd belongs to the MCP client and is never trusted — and the root is
    resolved and validated once, with the absolute path, project name and git branch announced before
    any tool runs. The read-only `get_project` tool returns the same facts, so a client can ask what it
    is attached to without guessing.
  - **Every refusal carries a code and a recovery hint.** A failing tool answers the CLI's own
    `{ok:false, error:{code, message, retryable, suggestion?}}` envelope, so one parser reads both
    surfaces. One code carries one suggestion wherever it appears, and the shared review-gate
    suggestions name both the MCP input and the CLI flag, so a client is never handed an instruction
    (`--report-file`) that does not exist on its surface. Three tools that used to report success for a
    task that was not there — `add_comment`, `attach_file`, and a link naming a missing task — now
    refuse with `TASK_NOT_FOUND` and write nothing.
  - **`dryRun` is a real preview.** Every mutating tool honours it from the tool input, not only from
    the transport, and a preview answers with a `notices` array carrying `{code:"DRY_RUN", …}` so a
    client can never read a dry run as a write that happened. A preview and the real call now agree on
    refusals too.
  - **Success payloads say what did not happen.** The non-fatal signal is one `notices` array of
    `{code, message}` — the same name and shape the CLI's `--json` uses — carrying `DRY_RUN`,
    `GIT_COMMITTED` and `GIT_COMMIT_FAILED`, so a failed auto-commit after a review transition is
    reported instead of silently dropped.

- 9b11d71: Add a stdio MCP transport: `vibeflow mcp --project <dir>`.

  An MCP client (Claude Desktop, Cursor, …) can now spawn one vibeflow MCP server per project — no port, no long-running process to manage. The server speaks JSON-RPC over stdin/stdout with the same 11-tool manifest as the HTTP transport. `--project` is required (the spawn cwd belongs to the client and is never trusted), the root is resolved and validated once at startup, startup announcements go to stderr so stdout carries nothing but protocol frames, and the process exits cleanly when the client closes stdin.

- 0101ea1: **Every refusal now says how to correct it, and three MCP tools that wrote to tasks that did not exist refuse instead.**

  ### Breaking for MCP consumers

  Two of these change what a call ANSWERS, not just how it explains itself, so a consumer that
  branches on `ok` or on a code has to be updated. Hence `minor` (0.x semver).

  - **`add_comment` and `attach_file` no longer return `ok:true` for an id that does not exist.** Both
    used to create state for a task that was not there (a ghost task file, and a file under
    `.vibeflow/tasks/files/<id>/`) and report success. They now return
    `{"ok":false,"error":{"code":"TASK_NOT_FOUND",…}}` and write nothing. A client that relied on
    `add_comment` creating the task it names has to create it first.
  - **A `parent` / `relates` / `blocks` link naming a task that does not exist is re-coded.** It used
    to refuse as a generic `UPDATE_TASK_ERROR`; it is now `TASK_NOT_FOUND`, with the same recovery text
    as every other `TASK_NOT_FOUND`. Branch on `TASK_NOT_FOUND`, not on `UPDATE_TASK_ERROR`.
  - **`verify_task` now accepts an id PREFIX**, like every other task tool (its own `dryRun` preview
    already did — the two disagreed). The engine's codes are unchanged: an id that resolves to nothing
    is still `E_NOT_FOUND`.

  The rest of this release is additive: a `suggestion` on refusals that had none, one text per code,
  and input `description`s. A consumer that only reads `code` is unaffected by those.

  ### Three tools mutated state for a task that was not there

  `add_comment` on an unknown id **created a task file** — a ghost task with `title:"Untitled"`,
  `selector:"/"`, `status:"todo"`, carrying the comment — and answered `ok:true` with a comment id.
  `attach_file` on an unknown id **wrote a file** under `.vibeflow/tasks/files/<id>/` and answered
  `ok:true` with a URL for a file belonging to a task that does not exist. Both told the agent the write
  happened, so there was nothing to recover from and the board gained tasks nobody created. The CLI
  refused the same calls with `TASK_NOT_FOUND`.

  One shared resolver — `resolveTaskOrRefusal` in `src/core/operations.ts` — now decides what an id
  means before any task-scoped tool touches state, and every mutating tool writes the _resolved_ id. A
  new e2e guard (`tests/e2e/mcp-task-existence-guard.test.ts`) derives the swept tool set from the
  manifest, calls each with an id that cannot exist, and asserts both that it refuses **and** that the
  tree under `.vibeflow/tasks` is unchanged **path by path and byte by byte** (every file is compared
  by content digest, so a rewritten file fails too) — so a future task-scoped tool is covered the day
  it lands. The same sweep asserts the cross-tool property this release exists for: **one code carries
  one `suggestion` wherever it appears**. It found a second live instance while being written —
  `VERIFY_REASON_REQUIRED` had one text from the attestation and another from the gate; both now return
  the single `VERIFY_REASON_REQUIRED_SUGGESTION`.

  A fourth defect, found while fixing the third: `buildUpdateLinks` dropped the producer's refusal code,
  so a `parent`/`relates`/`blocks` link targeting a task that does not exist refused as a generic
  `UPDATE_TASK_ERROR` — telling the client the _call_ was wrong when the truth was "that task does not
  exist". It now reports `TASK_NOT_FOUND` (or the producer's real code), with the same recovery text as
  every other `TASK_NOT_FOUND`.

  ### A refusal with no `suggestion` is not a refusal an agent can act on

  A code names which rule fired and leaves the agent guessing which input to change. Nineteen of the
  twenty-five error returns in `operations.ts` carried no `suggestion` at all, and `TASK_NOT_FOUND`
  carried _two different_ texts depending on which tool returned it. Now:

  - `TASK_NOT_FOUND` carries one identical suggestion on every tool that returns it.
  - The shared review-gate suggestions (`VERIFY_REQUIRED`, `VERIFY_REASON_REQUIRED`,
    `COMMIT_MESSAGE_REQUIRED`, `BRANCH_REQUIRED`, `REVIEW_COMMENT_REQUIRED`, both
    `VERIFY_FAILED_ATTESTED` refusals, `RESEARCH_VERIFY_NOT_ALLOWED`) name the **MCP input and the CLI
    flag**. The same string is read by the CLI and by MCP `update_task`, so a CLI-only suggestion
    was an answer an MCP client could not use. (The HTTP `PATCH` route is not a reader of this gate —
    it enforces the research rule inline — so it is not named here.)
  - `VerifyAttestationResolution` and `FileValidationResult` gained a `suggestion` field, because those
    two producers are the only place that knows why an input was refused and what a valid one is —
    without the field their callers had nothing to forward.
  - All twelve generic `catch` wrappers (`LIST_TASKS_ERROR` … `PUSH_TASKS_ERROR`, `UNSUPPORTED_FILE_TYPE`,
    `E_NO_BASELINE`) now say what to try instead of only naming the exception.
  - `verify_task` returns the CLI verify engine's own codes, several of which carry no text of their own
    (`E_NO_SELECTOR`, `E_AUTH_EXPIRED`, `E_APP_NOT_RUNNING`, …). The tool substitutes one fallback
    recovery line where the engine has none. **No engine code is renamed.**
  - The CLI's human output now prints the attestation refusal's `suggestion`; previously only the
    `--json` envelope carried it, so a human agent got the rule with nowhere to put the reason.
  - `RESEARCH_VERIFY_NOT_ALLOWED` is defined once (`RESEARCH_VERIFY_NOT_ALLOWED_REFUSAL` in
    `src/core/review-gate.ts`) and read by all three of its producers — the gate, the CLI's standalone
    `--set-verify` check, and that check's human printer — instead of being copied out three times.

  ### Schema errors arrive outside our vocabulary, and the README says so

  An input the tool's own schema rejects is refused by the **MCP SDK's input validation, before any
  vibeflow handler runs** — so this class has no vibeflow code and no `suggestion`, and vibeflow does
  not pretend otherwise. What arrives is `result.isError === true` with
  `MCP error -32602: Input validation error: … at <field>`, and the offending field is named. Because
  the code string is client-dependent (some clients normalise it into a label of their own), the README
  tells consumers to **recognise the class by its shape, not by a code string**.

  An **unknown tool** arrives the same way and with the same `-32602` — the SDK routes it through the
  same input-validation path — but it names the _tool_, not a field, so it is documented as a separate
  case with its own remedy rather than folded into a class whose own recognition rule would not match
  it. (JSON-RPC reserves `-32601` for "method not found"; the SDK does not use it here, and the e2e
  suite pins what actually arrives.)

  The one honest lever left: `tools/list` is the only place a client can read the contract before it
  fails, so the input shapes now publish a `description` for every field an agent commonly gets wrong —
  `id` on each task tool (a full id or a unique prefix — `export_prompt` matches ids exactly and says
  so), the `setVerify`/`verifyReason` pair, `limit`, `contentB64`, the comment body
  and `filename`.

### Patch Changes

- 4c1c73f: Fix the board's edge auto-scroll going quiet mid-drag at narrow viewports.

  The auto-scroll loop tracked the pointer from `dragover` alone, but Chromium fires `dragover` only over targets that accepted the drag and fires no drag event at all while the pointer is stationary — so the tracked position could go stale outside the 60px edge band while the user kept moving toward it. Measured at a 900px viewport: the last `dragover` landed exactly on the band boundary, the pointer held 40px from the right edge, and the board never scrolled — the done lane stayed unreachable during the drag even though scrolling to the end brings it fully into view. The loop now tracks `drag`, `dragenter` and `dragover`, so a held drag at the edge keeps scrolling until the board cannot scroll further.

- ab63f8a: The review gate emits its error **code** under `--json`.

  A review transition refused by the shared review gate (`checkReviewTransition` — the same code the CLI and the MCP `update_task` tool run) previously printed human prose on stdout even with `--json`; the CLI's duplicate comment pre-check returned before the gate could be consulted. That duplicate is deleted — the unified gate is the single source of truth — and a gate refusal now writes the standard `{ok:false, error:{code, message, retryable, suggestion}}` envelope to **stderr** with exit code 2. All gate codes are covered: `REVIEW_COMMENT_REQUIRED`, `COMMIT_MESSAGE_REQUIRED`, `BRANCH_REQUIRED`, `VERIFY_REQUIRED`, `VERIFY_FAILED_ATTESTED`, `VERIFY_REASON_REQUIRED`, `RESEARCH_REPORT_REQUIRED`, `RESEARCH_VERIFY_NOT_ALLOWED`.

  The richer implementation-report guidance ("what was changed and why · key decisions and trade-offs · anything future agents should know") moved from the deleted CLI pre-check into the gate's own suggestion, so the CLI and MCP `update_task` both show it. Human (non-`--json`) output keeps the same guidance and exit code.

  Two further refusals in the same command had the same defect and are also fixed: a Research task given `--set-verify` (`RESEARCH_VERIFY_NOT_ALLOWED`) and an invalid attestation flag combination (`VERIFY_REASON_REQUIRED`, or `E_USAGE` when `--verify-reason` is passed without `--set-verify cannot`) printed prose on stdout even under `--json`. Both now write the standard envelope to stderr with exit code 2, using the same codes the gate uses. A refused `--set-verify` therefore reports one code whichever path rejects it first.

- ad32e60: Make the CLI↔MCP mapping automatically verified and fix the four divergences it caught.

  - `add_comment`'s `cliRef` now names the form that actually works (`tasks --edit <id> --comment`); a bare `tasks --comment <text>` used to exit 0 while writing nothing and now fails with `E_USAGE` (exit 2). It only affects an invocation that did nothing before.
  - The MCP server advertises the real package version instead of `0.1.0` (`serverInfo.version` now equals `package.json`).
  - `tools/list` now returns tool `annotations` (readOnly/destructive/idempotent/openWorld hints) — additive for clients.
  - `push_tasks` success responses always carry a parseable JSON text payload instead of a possible `text: undefined` envelope.

  Verification added: the commander tree is introspectable without executing the CLI (`createProgram()`), G1 fails the build when a CLI flag is neither mapped to a tool nor explicitly classified in `intentionallyNotExposed`, G2 cross-checks commander introspection against the built binary's `--help`, and G4 keeps the MCP layer off argv/commander with every tool delegating to `core/operations`.

- 9559d4a: Align the MCP server's refusals and inputs with the CLI's own contracts.

  > **Read `steps` below as superseded.** This change introduces the field; a later change in the same
  > release renames the wire key to `notices` and makes every entry a `{code, message}` object. The
  > narrative is kept as written because it is what the code did at this commit; the shipped wire is
  > described in `empty-board-and-notices.md`.

  **Error envelopes.** A failing MCP tool returned `{error, message, suggestion}` while `tasks --json` returns `{ok:false, error:{code, message, retryable, suggestion?}}`. A machine consumer could not parse the two surfaces the same way — the same problem the `--json` work fixed for the CLI. `formatResult` now emits the CLI envelope verbatim, with `retryable` defaulted to `false` and `suggestion` omitted when the operation set none. Success payloads keep the raw JSON data shape, the right MCP convention, with one addition: an operation that produces `steps` now emits them as a sibling key (see below).

  **`add_comment`'s body is now `comment`,** not `text`. The CLI flag is `--comment` and `update_task` already uses `comment`, so one concept had two names. `vibeflow mcp` is not yet published, so there is no external consumer to break.

  **Success payloads now carry `steps`.** `formatResult` serialised `result.data` and dropped `result.steps` entirely, so over MCP a `dryRun:true` preview was byte-identical to a real write — `attach_file {dryRun:true}` returned the same `{name,size,url}` as the write that saved the file — and an agent could not tell "nothing was written" from "it was written". The same omission hid a failed auto-commit: `update_task` moves a task to review and commits, and when the commit fails it still answers `ok:true` with the only signal, `steps:["Commit failed: …"]`, in the discarded field. `steps` is now emitted as a sibling key on the returned object whenever an operation produces it, so a preview carries its `["Dry run: …"]` marker and a failed commit carries its reason. A plain read has no `steps`, so its payload is unchanged.

  **`update_task` honours `branch` at the review gate.** The MCP path called `checkReviewTransition` without the `branch` the input supplied, so with the create-branch setting ON a `status:"review"` transition was refused `BRANCH_REQUIRED` even though the caller had passed a branch — a requested-but-ignored input, the same bug class as the dry-run one above. The CLI has passed `branch` to this gate all along; MCP now does too.

  **`verify_task`'s preview refuses an unknown id like the real call.** `dryRun:true` answered `ok:true` with `data:null` for an id the real path rejects with `E_NOT_FOUND` (`update_task`'s preview already refused the same case), so the two previews disagreed. The preview now returns the same `E_NOT_FOUND` and message the verify engine raises.

  **MCP now honours the `dryRun` it advertises.** `create_task`, `update_task`, `claim_next_task`, `add_comment` and `attach_file` all declared a `dryRun` input and all ignored it — the operations read only the transport-level `ctx.dryRun`, which the stdio server never sets, so a preview performed a REAL WRITE. Both sources are honoured now, and a test asserts every mutating tool in the manifest declares a `dryRun` input at all, so a new one cannot be added without a preview.

  **MCP now enforces the CLI's attestation rules.** `update_task` accepted `setVerify:"cannot"` with no `verifyReason` and a bare `verifyReason` with no verdict, recording nothing in either case. It now routes through the same `resolveVerifyAttestation` validator the CLI's `--edit` path uses, so `VERIFY_REASON_REQUIRED` and `E_USAGE` reach MCP clients too.

  **`verify_task` accepts `dryRun`.** Every other mutating tool exposed one, and the manifest's own classification of `tasks --dry-run` says so — but `verify_task` mutated the task (system comment, verdict) while advertising no preview, so a client could not ask what it would do. `dryRun:true` now returns the task plus a `steps` preview and short-circuits before the engine, which shells out to a browser. Still unpublished, so no consumer to break.

  **One id-resolution rule, three surfaces.** The CLI, the HTTP `PATCH`/create route and the MCP tools each inlined "full id, or a prefix of one" at their own call sites, which is how they drifted. It now lives in one helper in `core/tasks.ts` and every surface calls it. On the CLI surfaces the behaviour is unchanged — `tasks --get`, `tasks --edit` and the `tasks --dry-run` SaaS path resolved prefixes already. Over MCP it is a fix, not a no-op: `get_task` and `update_task` were exact-match and returned `TASK_NOT_FOUND` for every prefix, and now resolve like `--edit` does. `create_task` also stops scanning the task store twice to resolve `parent`.

  `patch`, not `minor`: every change here is a bug fix to an unpublished surface — the behaviour is deterministic, but `vibeflow mcp` is not on npm yet, so the manifest is the only consumer of the renamed field, and the envelope change is a breaking _reshape_ of an internal wire format rather than a new capability. `minor` is reserved in this repo for the breaking `--json` reshape, which shipped as a documented payload change in this same release; these are the follow-up corrections to it.

- adfa669: Fix the detail panel disappearing when you press the mouse on a task card, and harden the file-preview URL check.

  A mousedown on a task card used to be treated as a click outside the panel, so the panel closed on mouse-down — before the click itself. Closing it also collapses the board's reserved right inset, so every card reflowed mid-gesture and the click could land on a different element, making the card you pressed never open. A card press is no longer an outside click: the click that follows decides which task is shown, and a pending comment still prompts before anything is dismissed.

  The file-preview guard now resolves the URL against the page origin instead of comparing string prefixes, closing two off-origin cases (`/\evil.com` and a tab-split `//evil.com`) that passed the prefix test and resolved to an external host.

- 96ba5c7: `serve` and `kanban` now resolve, validate, and announce the project root at startup instead of silently trusting the cwd.

  - New `--project <dir>` flag on `serve` and `kanban` selects the project root explicitly (on `serve` it applies to API-only/MCP mode; an HTML target still derives its own directory).
  - Startup prints `✓ Project root: <absolute path> (<name>, branch <branch|none>)` before anything is created.
  - Obvious non-projects are refused with exit code 2 and an error naming `--project`: the filesystem root, your home directory, and a directory that is neither a git repo nor a `.vibeflow/` store. `.vibeflow/` is never created before validation passes, and the server layer hard-refuses `/` and `$HOME` even for programmatic callers that bypass the CLI.
  - The MCP `initialize` handshake now reports the resolved project: `instructions` names the absolute root, project name, git branch, and mode, so a client can see which project it is about to mutate before any tool call.

- 2b48dfa: A `RESEARCH_REPORT_REQUIRED` refusal now names the MCP recovery path.

  The refusal's `suggestion` named only `--report-file ./my-report.md` — a flag no MCP client
  has, so a client told to "pass a .md report" was given an instruction it could not follow.
  It now names both routes: `attach_file` with a `.md` filename (MCP) and `--report-file`
  (CLI), since the same gate serves both surfaces. `RESEARCH_VERIFY_NOT_ALLOWED` names the
  same recovery for the same reason.

  The `attach_file` tool description — the only documentation an MCP client reads, and what
  `tools/list` echoes — now states that a `.md` filename is what satisfies the research-report
  gate for a `type:"Research"` task, instead of describing base64 attachment and nothing else.

  No behaviour changes: the gate, the flags and the file attachments are all exactly as before.

## 0.17.2

### Patch Changes

- 345dcd5: Fix the board's comment API routes not awaiting their writes. `POST`/`PATCH`/`DELETE` on
  `/api/tasks/:id/comments` called `addComment`/`updateComment`/`deleteComment` without `await`, so a
  failing write could respond before it completed — the client could be told a comment was saved
  while the write had actually errored. The handlers are now `async` and await the result.
- 1ef4636: Fix standalone `--set-verify` on Research tasks: previously `--set-verify pass` on a Research task silently succeeded (exit 0) without writing anything, and `--dry-run --set-verify pass` showed `verified: true` in the preview. Both now error with `RESEARCH_VERIFY_NOT_ALLOWED` and non-zero exit, matching the existing review-gate behaviour.
- 70b7a1d: Harden the kanban board's whole-object task replacement against field loss, and add a permanent staleness regression guard for the verify badge. Three board sites (`patchTask` and the two drag/reparent response handlers) previously swapped the stored task for the raw server response (`data.task!`), bypassing `mergeTaskFromPayload` — a response omitting `verified` would have dropped the badge through a side door (the same trap as 088a2c1), and any response would have blanked server-computed counts (`commentCount`, `fileCount`) it doesn't carry. All three now route through the shared merge helper with strict-boolean `verified` semantics (absence clears a verdict, never preserves a stale pass). Also adds `tests/playwright/kanban-verify-badge-persistence.test.ts`: a hermetic Playwright guard that seeds a verified review task, asserts the badge survives card open / 5 s idle / panel close, names any HTTP endpoint or WebSocket frame that drops `verified`, and fails loudly — "board serves a stale inlined bundle — rebuild and restart the board process" — when the served client bundle is not the current build (the kanban bundle is inlined into the served HTML at process start, so a board started before a rebuild serves pre-fix JS forever; this trap has now cost three debugging sessions).
- 088a2c1: Fix the kanban live-update merge silently dropping task fields. The WebSocket `task-changed` handler rebuilt each task from a field allowlist that omitted nine of the 35 `Task` fields — most visibly `verified`, so the verify badge never appeared live after `--set-verify` and disappeared whenever a card was opened (the `/opened` broadcast replaced the stored task without it). `branchName`, `annotatedElementText`, `commitPushed`, `files`, `authorName`, `assigneeName`, `agent` and `model` were dropped the same way. The mapping is now a single tested `mergeTaskFromPayload` in `@vibeflow-tools/ui` with a compile-time exhaustiveness guard, so the next task field added to the type fails the build instead of shipping dropped. `verified` uses strict-boolean semantics (absence clears a stored verdict — required for `--set-verify cannot` and claim resets), and GET-only `commitPushed` is preserved from existing state rather than mapped.
- fc901ca: Add npm discoverability metadata to published packages: `homepage`, `repository`, and `bugs` fields now point to https://www.vibeflow.tools and github.com/zorcec/vibeflow.
- 2a85f41: Use distinct animated GIF demo images in the README. GitHub and npm render animated WebP as a static first frame, so the previous embeds showed stills (before that, both image slots pointed at the same 2 MB GIF, so "See It in Action" just repeated the hero animation). The hero now loads a 7.4 s board-and-drag walkthrough (`showcase-hq.gif`, 2.96 MB) and the section loads a different 9.9 s walkthrough covering drag, parent/child expansion and the full ticket (`board-flow-hq.gif`, 5.11 MB) — full-frame 1600×1000 at 12.5 fps, both under GitHub camo's 5 MB cap, and the two slots show different clips.

## 0.17.1

### Patch Changes

- dbeb1bd: Stop shipping demo media in the npm tarball. Removed the orphaned `docs/demo/` directory (5 GIFs, 5 MP4s, 5 WEBMs, 1 PNG) and dropped it from the package `files` list — the README already links the showcase from `https://www.vibeflow.tools/assets/demo/showcase.gif`, so the local copies were unused. Package size drops from 28.1 MB to 1.1 MB.
- 0fce152: Make `tasks --commit` path-scoped so it can no longer sweep another lane's staged work into a task's commit. The command now commits only the task's own record (its JSON file and attachments directory) by default, or exactly the paths given after `--`:

  ```
  vibeflow tasks --commit --task <id> --message "<msg>" -- <paths...>
  ```

  Every other staged path is left untouched in the index, and a warning names them when no paths are given. When there is nothing to commit the command no longer fails — it links the existing HEAD to the task and says so, so a task is never left without a commit link. The `--commit` workflow hints now show the pathspec form.

## 0.17.0

### Minor Changes

- a45316b: Add `--set-verify pass|fail|cannot` tri-state flag for task verification. Replaces the old boolean `--verified`/`--verify-failed`/`--unset-verified` with a more expressive system:

  - `pass` — task verified correctly
  - `fail` — task verified as incorrect
  - `cannot` — task cannot be verified here (records reason)

  The `cannot` state is the honest state for unverifiable tasks — it shows no badge and records the reason in task activity.

### Patch Changes

- a45316b: Update README to use showcase GIF from deployed website (absolute URLs). All demo images now point to `https://www.vibeflow.tools/assets/demo/showcase.gif` instead of relative `docs/demo/` paths.

## 0.16.0

### Minor Changes

- Replace the `--verified` / `--verify-failed` / `--unset-verified` attestation flags with a single tri-state `--set-verify pass|fail|cannot` flag plus `--verify-reason` (required for `cannot`). BREAKING: the three old flags and `--skip-verify` are removed — callers must switch to `--set-verify`. Semantics: `pass` attests the task IS implemented correctly (verified=true, green badge, review allowed); `fail` attests it is NOT correct (verified=false, amber badge, review BLOCKED); `cannot` with `--verify-reason "<why>"` clears the verdict to absent (no badge) and records the reason in the task's activity so the detail panel shows it. Omitting a verdict on an annotated task at the review transition now blocks with an error naming all three options (`--set-verify pass|fail|cannot`).

## 0.15.0

### Minor Changes

- be7ffc3: Theming support: pick from six curated themes — Dark, Light, High contrast, Rosé Pine Dawn, Dracula and Gruvbox Dark — in Settings → Theme, where each is a swatch chip with a live preview. Apply commits it, Cancel reverts. Built on design tokens, so every surface (board, cards, detail panel, modals) follows the theme.

  ### Highlights

  - Parent-child task linking and many related improvements in the UI!

  - Swagger in the CLI: `vibeflow openapi [--yaml]` prints the bundled OpenAPI spec, and the local board server serves it at `GET /api/openapi.json` for the checked-in API contract.

  - The versioned API surface is now `/api/v0/**` (renamed from `/api/v1/**`, no backwards-compatibility alias — the old path is gone).

- 9bd33ee: List and claim root tasks only, and return a root's children with it.

  `vibeflow tasks` now lists ROOT tasks only — a task with a parent is not shown as a peer, because it belongs to its parent, matching how the board renders it. A footer reports how many child tasks the query matched and names the flag that reveals them, so the count is never hidden silently. Pass `--children` to include them.

  `vibeflow tasks --next` now considers only root tasks whose own status is `todo`. It never claims a child: the root is the unit of work, and the result carries that root's children with their ids, titles and statuses so an agent can see what remains without a second call. `--get <id>` is unaffected and still resolves any task, child or root.

  The MCP tools follow the same rule: `list_tasks` returns roots only (set `children: true` to include them, and read `hiddenChildren` for how many were omitted), and `claim_next_task` never claims a child.

### Patch Changes

- be35afc: `verified` is now an agent attestation instead of a mechanical verdict. Until now `vibeflow verify` wrote the flag itself from two page facts — the annotated element still resolved and the page logged no NEW console errors — and nothing else. That cannot tell whether the task was accomplished, so a task asking for a green button could be shipped red and still come back `verified: true`. Verify now stops at evidence: it still produces the diff, the snapshot artifacts and the verdict, and it prints its `ok` signal clearly labelled as page-health evidence, but it no longer writes `verified` or decides anything.

  The agent decides, and attests when it moves the task to review: `tasks --edit <id> --set-status review --verified` records "I verified this and the task IS implemented correctly", while `--verify-failed` records the opposite verdict ("I verified this and it is NOT correct") instead of leaving the state unknown. `--verified` is required by the review gate for annotated tasks (those with a URL and a selector), the rest of the gates unchanged. `verified: false` can never reach review: the transition is rejected whether the agent attested the failure on this transition, attested it earlier, or carries it from before. A stored `true` no longer satisfies the gate either — an attestation must be carried by the transition that moves the task to review, so a stale or mechanically-written value cannot over-claim.

  Claiming a task still resets the flag to absent, and the tri-state keeps its meaning: `true` = verified, implemented correctly; `false` = verified, NOT implemented correctly; absent = nothing assessed yet. Passing the verdict flags with a claim records it explicitly, so an agent can park a task it verified as wrong. The generated agent instructions now say all of this in place of the old "verify the fix" line, which never mentioned that verify sets nothing or what it actually proves. The MCP `update_task` tool accepts the same `verified` boolean for parity; the human/UI PATCH path still cannot set or require the attestation.

- b1a21bb: Fix `--comment` being silently discarded outside a review transition.

  The comment was written only when `--set-status review` was also passed, so adding a note to a todo, backlog or in-progress task accepted the flag and then threw the text away. The CLI printed `comment: added` unconditionally and before the write resolved, so the loss was invisible.

  The comment is now written for any status, awaited, and reported only after the write succeeds — with a real error and a non-zero exit code on failure. `--comment` alone is also treated as an edit, so it no longer falls through to the help output.

- 1ec93d3: Scope the review auto-commit to the task's own file and attachments instead of committing the whole shared index.

  Concurrent agent lanes share one git index in one working tree, so the CLI's plain `git commit` committed whatever any lane had staged: a lane's screenshots and task JSON could land inside a different task's commit, and a foreign deletion was once swept into an unrelated commit. `git show <sha>` then lied about what a task changed. The auto-commit now commits only staged paths that belong to the task being recorded — its `.vibeflow/tasks/<date>/<id>.json` and files under `.vibeflow/tasks/files/<id>/` — and leaves any other lane's staged files untouched.

  When the task's own file is not staged the commit no longer runs, and the failure message now says the task WAS updated (its status and comment are already saved) and names the exact path to stage, rather than the old wording that implied nothing had been written.

- 2a98eb8: The CLI build now syncs every emitted chunk into `dist` and fails loudly if any is missing.

  `tsup`'s onSuccess hook copies the code-split chunks the packaged entry
  (`dist/index.js`) loads. That copy step was a hand-maintained regex allowlist, and
  forgetting to extend it when a new dynamic import was added shipped a broken package:
  `verify-attestation` was emitted but never synced, so every `vibeflow tasks --edit`
  crashed with `ERR_MODULE_NOT_FOUND`. The build succeeded and the unit suite stayed
  green, because the tests import from `src/`, not from `dist/`.

  The allowlist is replaced by a glob that copies every emitted `.js` module, and the
  build now asserts that every relative import in the packaged entry resolves on disk,
  so a broken `dist` can no longer be produced. A regression test
  (`tests/e2e/tsup-chunk-sync.test.ts`) asserts the same invariant against the built
  output.

- 9792296: Fix login test timeout caused by .vibeflow/tasks directory growth in repo root
- 385e4f9: Fix the kanban board's centre drop (make-child) on normal-height cards. The reorder bands above and below a card were clamped to a 32px minimum with no cap, so on any card 64px or shorter the two bands overlapped and consumed the whole card: every drop classified as top or bottom, and dropping on the centre of a card silently reordered instead of nesting the task as a child. The bands are now capped so a centre zone always remains, while edge drops near the top or bottom still reorder.
- 9d3d324: Kanban: a task opened from the In Progress, Review or Done lane is no longer left hidden behind the detail panel.

  The detail panel is an absolutely positioned overlay, so on a viewport narrower than board + panel it covers the card that was just clicked — and the board's own scroll range was too small to bring that card back (at 1440x900 it was 64px), leaving closing the panel as the only recovery. The board is now inset by the panel's live width while the panel is open, and the clicked card is scrolled into the visible band once, restoring the previous scroll position when the panel closes. Wide viewports where nothing is covered are unaffected.

- 1c7e9e4: Fix drag reachability: auto-scroll the board and lanes when a dragged card nears an edge.

  Dragging a task to a column or row that was off-screen was previously impossible — there was no edge auto-scroll, so a lane taller or wider than the viewport (the Done column is clipped at 1310px) could not be reached at all. Dragging now scrolls the board horizontally and the lane under the pointer vertically, with the speed ramping up as the pointer approaches the edge.

  The scroll zone is 60px with a maximum of 14px per frame. A pointer held outside the container counts as full penetration rather than stopping the scroll.

- 87748ad: Dragging a kanban card no longer aborts the moment it starts. The dragstart handler updated React state synchronously, and React flushes those updates inside the very dispatch Chromium uses to initiate the native drag — the resulting board re-render (child drop slots inserted into every childless card, column restyling) raced the drag-image capture and killed the session. The drag then ended a few pixels in with no `dragenter`, `dragover` or `drop`, so nothing could be reordered or moved and no request was ever sent. The drag source is now registered synchronously in refs and the drag session, and every rendering side effect (the drag highlight, hover intent, source state) is deferred by one macrotask, after the browser owns the drag. Reordering, cross-column moves, make-child and tree drags all behave as before.
- b1a21bb: Fix the empty leading gutter on unverified cards.

  In a lane where any card shows a verdict, every card reserved an 11px slot — including cards with no verdict, which rendered an empty box that looked like a badge that had failed to load.

  The space is still reserved, because a lane's titles must share one x-offset. It is now an invisible, non-semantic spacer rather than a mark box: `data-role="leading-slot"` exists only when a mark is actually painted.

- f8d6e67: Remove the empty gap before card titles.

  A card with no status mark rendered an empty slot, leaving a visible gap before
  its title — indistinguishable from a badge that had failed to load. This affected
  every card without a verdict in the review and done lanes, including all Research
  tasks, which can never carry one.

  A card that draws no mark now renders nothing at all: no box, and no reserved
  space. Titles in a lane with mixed marks no longer share one x-offset; that
  alignment guarantee is deliberately given up, because a gap that reads as a
  broken badge is worse than a ragged left edge.

- 2ffc278: Draw one status mark per kanban card. The card's leading slot was assembled inline in two places and the copies disagreed: the single-row card (the done lane and the compact view) chose one glyph, while the multi-row card appended a loader, a verify glyph and an unread dot. An in-progress card that was also verified painted up to three marks, and its title started 27px further right than the card below it; a verified review card showed the verdict plus the unread dot. Both layouts now draw the slot through one shared component that picks a single mark by a documented precedence — verify verdict, in-flight activity, done affordance, unread dot, lane dot — inside a fixed-width box, so every card in a lane starts its title at the same x. A verify verdict is also now shown only in the review and done lanes, on cards and on child rows; backlog / todo / in-progress keep their plain status glyph, which means the in-progress + verified pair (a loader beside a check) no longer renders anywhere. The verdict tooltips now state the correctness verdict — "Verified — implemented correctly" / "Failed verification — not implemented correctly" — instead of "Verification failed".
- 1c4374c: Show all three verify states on kanban cards. The only verify marker used to be a `✓ VERIFIED` chip gated on the `done` column, but verify runs before `review`, so a verified task sitting in review — the normal end state — showed nothing, and a FAILED verify looked exactly like one that never ran. A verify verdict now rides the leading icon slot on every card and child row: a check for passed, an alert for failed, and nothing when there is no verdict. It sits beside the in-progress loader instead of replacing it, so an in-progress task that is also verified reads correctly, and it names itself (`title`/`aria-label`: "Verified" / "Verification failed") so the state never relies on colour alone. The `done` chip is replaced by this glyph so a card never carries two markers for one fact.

  The persisted `verified` flag is now genuinely tri-state. Reading a task preserves an absent flag as `undefined` instead of collapsing it to `false`, and claiming a task (status → in-progress) clears the flag rather than writing `false`; `false` therefore uniquely means "the last verify failed" and `undefined` means "never verified". On a failed verify the CLI now ends with an explicit next step — "fix the issues above, then re-run: `vibeflow verify <task-id>`" — instead of stopping at the error.

- 26473be: The verification badge is no longer shown on Research tasks. The verdict gate was scoped to the review and done lanes but never looked at the task's type, so a Research task that carried a `verified` value rendered the amber "failed verification" glyph — a verdict about a UI change that Research tasks never make (they produce a findings report, not code). The gate is now one predicate, read by the cards and the child rows alike, that requires a verdict lane AND a type that can be verified: Research is excluded, and the stored values are left untouched (only their display stops). Every other type the store carries still shows its verdict — Enhancement, Feature and Chore, and the tasks with no type at all, which resolve to the generic Task everywhere else in the board.

  The leading status slot is no longer reserved in a lane that draws no mark. The slot's width was reserved unconditionally so that titles could not shift between cards of the same lane (the "3 marks / title moves 27px" fix), which left an empty 11px gutter before the title of any card with no mark — and an empty 12px one in the single-row (done and compact) layout, whose lane-dot fallback had a colour but no box and so rendered 0px wide. The reservation is now decided once per lane: a lane that draws at least one mark keeps reserving for all of its cards, so their titles stay aligned; a lane that draws none reserves nothing and its titles sit flush. The row layout's lane dot now has a real 7px box.

- 768cd00: MCP `update_task` can now clear the `verified` attestation, matching `tasks --edit --unset-verified`.

  Pass `verified: null` to remove the stored verdict and leave the task with no verdict at all — the honest state for a task that cannot be assessed on this surface. The field was previously `boolean`-only, so an MCP-based agent had no way to express "clear it": it could only leave a stale value or write `false`, and `false` is a completed verdict that the task IS implemented incorrectly, not "not assessed". `null` maps directly onto the tri-state's absent value and is distinct from `false`, which is still stored as a real failure verdict. Omitting the field continues to leave any stored verdict untouched. The tool description now spells out all three values, and the review gate treats `verified: null` as no attestation, so it can never satisfy the positive-attestation requirement.

- 3d413b7: `tasks --edit --report-file` now fails loudly instead of being silently ignored. Providing the flag on a task that is not a Research task exits with a usage error and leaves the task untouched, and using the flag without `--set-status review` exits with a usage error. Previously both invocations appeared to succeed: the report was neither uploaded nor deleted, yet the status change went through.
- 2d6699e: Research tasks can no longer carry a `verified` attestation.

  A Research task produces a report and has no annotated UI element to verify, so any
  `verified` value on it is meaningless — and under the tri-state semantics a stored
  `false` reads as "verified as NOT implemented correctly", an active lie. The value is
  now scrubbed on read (`normalizeTask`) and on write (`updateTask` / `writeTaskJson`),
  so it can never be observed or persisted whatever wrote it.

  The review gate no longer demands a verification attestation for a Research task, even
  when it has a URL and selector (the reproduced case: a Research task with
  `url` + `selector "#main"` had its review transition refused until `--skip-verify`).
  An attestation passed on a Research review transition is now refused loudly with
  `RESEARCH_VERIFY_NOT_ALLOWED` instead of being dropped silently. Task, Bug, Feature,
  and Enhancement tasks are unaffected.

- 6a1467e: The SaaS/online task contract now carries the `verified` tri-state instead of dropping it.

  `updateTaskSchema.patch` accepts `verified` as a nullable boolean — `true`/`false` are the agent's verdicts, `null` clears it back to absent, and omitting it leaves the stored value untouched. The CLI's online client (`SaasTask`, `updateSaasTask`) understands the same tri-state, so a local `--verified` / `--verify-failed` / `--unset-verified` is no longer lost on the way to or from the server: `vibeflow push` already ships the raw task JSON, and the server now round-trips the field unchanged. An absent verdict stays absent — it is never coerced to `false`, which would report a never-assessed task as failed verification.

- b7a71d5: Fix the "Require verify before review" description in Settings — it described the wrong mechanism and ran long.

  The copy said the CLI "enforces vibeflow verify before setting status to review". That is not what happens: the gate requires the agent's `--verified` **attestation** at the review transition. `vibeflow verify` only gathers evidence — it cannot decide whether the task was accomplished, and it does not set the flag. The description now names the attestation, keeps the scope (tasks with a URL and selector) and the reset behaviour (cleared when the task returns to in-progress), and is roughly a third shorter.

- be485d2: Cancel in the kanban Settings modal now undoes a theme changed on the Theme tab instead of leaving it applied. Selecting a theme applies a live preview only; Apply commits it, while Cancel, the X, Escape and the backdrop rewind both the applied theme and the stored preference to the value the modal opened with. The shared `SettingsModal` stays appearance-agnostic: its `appearance` slot may now be a render function that receives a per-open lifecycle handle, which is how the CLI's theme switcher takes part in Apply and Cancel. Choosing "System" reverts to whatever was stored before, including clearing the key again.
- 8d3fd54: Move the kanban theme picker into its own Settings tab and strip it back to a compact swatch grid. The shared `SettingsModal` now renders the `appearance` slot in a dedicated tab named by the surface (`appearanceTab`) instead of appending it to the bottom of the Board tab, so the modal stays appearance-agnostic and other consumers keep their two tabs. Each choice is now one chip — the registry preview swatch plus the theme name — with the per-option descriptions reduced to a native tooltip and the group hint moved to screen-reader-only text; keyboard navigation, focus visibility, radio semantics and the selected state (a check on the active chip) are unchanged.
- 237269f: Agent instructions now tell an agent to attempt verification on **every** task, and give it a way to record that a task genuinely cannot be verified.

  Verification is no longer implied to be optional evidence. The instructions state that a UI task (one with a URL and a selector) must run `vibeflow verify <id>` **and** be judged by the agent, because verify only proves the annotated element still resolves and that the page logged no NEW console errors — it cannot tell whether the ticket was accomplished. They name the real counterexamples that pass verify but are wrong (painting a button green when the ticket said red; fixing a different bug), and spell out how to verify a non-UI task by inspecting its artifact (for a rename, grep the old string and assert zero occurrences; for links, resolve every href and assert none 404; for a README, confirm every referenced file exists and ships in the package's `files` list; for a command reference, confirm each documented command exists in `--help`).

  An unverifiable task must not carry a stale or false verdict, so `verified` can now be cleared back to absent with `tasks --edit <id> --unset-verified`. Absence means "not assessed here" and the kanban renders no badge for it, whereas `--verify-failed` still means "verified as WRONG" and is rejected by the review gate. The three attestation flags are mutually exclusive; combining them fails loudly.

  Also fixes a silent no-op: `tasks --edit <id> --verified` (or `--verify-failed`) with no other edit used to fall through to the browse/help output and exit 0 without writing anything, because the edit guard omitted the attestation flags. The flags are now edits, so the attestation is written (or the clear performed) instead of silently discarded. The `dist/index.js` chunk sync now also copies the dynamically-imported `verify-attestation` chunk, which the CLI edit path loads at runtime.

- 6cbb1fa: Surface page-capture truncation in `vibeflow verify`. The page-wide capture stops at 1000 elements and records `truncated: true` on the snapshot, but nothing read that flag: the style summary hardcoded `truncated: false` and the flag never reached the result, so a page larger than the cap produced a diff over a silent subset while the agent was told nothing had been skipped — a false negative, the one failure mode that cannot be noticed. Verify now carries the snapshot's real value through to the result, the page diff and the structure queries, and prints a prominent warning in the same voice as its other warnings (`WARNING: capture truncated at 1000 elements — elements beyond the cap were NOT compared. "No change" results for those elements are unreliable.`) both in the CLI output and in the system comment it writes. The `style_query` and `html_query` tools report the flag and attach the same warning to their output. No change to what `verified` means: a truncated run still leaves the correctness verdict to the agent, it just can no longer be mistaken for a complete one.
- 2d60fc9: Fix the verify-before-review gate: it now looks for `baseline.json` in the real evidence directory (`.vibeflow/tasks/files/<task-id>`) instead of a hardcoded `.vibeflow/files/<task-id>` path that never held evidence. Unverified UI tasks are once again blocked from moving to review.
- 2e07af0: Fix page-wide verification capture: `vibeflow verify` now runs a self-contained page callback instead of passing helper functions across the Playwright boundary, so `verify-all-styles.json` (and the derived `verify-page-diff.json`) are written again and the page-wide style/HTML query tools work. Evidence-capture failures are now reported instead of being silently swallowed.
- 7182925: Fix the verify style diff: the annotation baseline and the verify-time capture now use the same `RELEVANT_STYLES` property set, and the diff compares only properties recorded on both sides. Previously verify captured every computed style (~476 in chromium) against a 62-property baseline, so a no-op page reported ~437 false `"" → value` changes and buried the real ones.

## 0.14.0

### Minor Changes

- e786873: Remove-link dialog: child-aware confirmation with move-up/delete-children radio options, server-side detach endpoint, and board-level wiring.
- ffcbd90: What's New modal surfaces an aggregated Highlights region from manually tagged `### Highlights` changeset subsections.

- 73a9ef0: Kanban delete dialog offers recursive delete: parent with children now shows keep / unlink / delete-whole-subtree options
- 52f63e2: Kanban card expand/collapse state is now persisted per user and restored across reloads; the unread indicator only shows for tasks you have not opened.

- 0f091ed: Parent task concept: tasks can now be linked hierarchically with parent-child relationships. Children group under their parent in the kanban board with a ⤷N chip that morphs to a chevron on hover. The expanded tree shows child rows with status dots, priority badges, and inline drag-and-drop for reparenting up to 8 levels deep. The detail panel has a Relations area listing children, parents and blocked tasks, with click-through navigation. Parent links survive workspace sync, and a link pointing at a task that is no longer present is flagged as an orphan rather than silently dropped. The delete dialog offers recursive subtree deletion, and the detach dialog allows unlinking children without deleting them.

- 1940099: Kanban task details panel lists every relation type: the Relations area now renders one group per non-empty relation type — CHILDREN as a recursive tree, plus PARENTS, BLOCKS and RELATED as flat rows with a hover Unlink action. `related` and `blocks` links were previously visible only as count chips. The card's in-card children tree is unchanged.
- 52d34dd: Fix kanban drag/order correctness. `tasks --add` and every other create surface now mint a unique, monotonic `sortKey` derived from the store maximum instead of the constant `0000000001000000` that every create collided on (the collision made a card dropped between two such cards jump past both). A new one-time maintenance command, `tasks --reindex-sort-keys` (honors `--dry-run` and `--json`, idempotent, order-preserving), heals the existing keyless and duplicate-key tasks by re-keying them in rendered order while leaving well-formed, store-unique keys untouched. The reindex writes only `sortKey`/`updated` through a byte-preserving path, so legacy fields (such as the singleton `commit`) are never dropped.
- 3c6915e: `vibeflow tasks --add --parent <task-id>` creates a task as a child of an existing task in one command. `--parent` accepts a full id or a unique prefix (resolved the same way `--get`/`--set-parent` resolve ids), writes the same `parent` link the `--edit --set-parent` path writes (`links: [{ taskId, type: "parent" }]`), and rejects a dangling target with the same wording. It is `--add`-only; without `--add` it prints a usage error. The MCP `create_task` tool and `POST /api/tasks` accept the same optional `parent`, and `--add --json` returns the new task with its `links` field. `--edit` keeps using `--set-parent` / `--no-parent` unchanged.

### Patch Changes

- 77f8c09: Fix task `author` attribution: `tasks --add` and status transitions now stamp the task-store git identity, so an agent-created or transitioned task shows the same author as a human-created one.
- 0b9ac7d: Cascade done status to descendants: when a parent task is moved to done, all children and grandchildren are also marked done. Server-side authoritative cascade in PATCH handler + client-side optimistic update in kanban drag-drop.
- 9cead5d: Server: accept legacy comment IDs in `isValidCommentId` (and the matching tRPC `commentIdSchema`). SaaS-era IDs (10–14 lowercase alphanumerics such as `mnrrhpi0f9mxv`) and hand-written `-`/`_` slugs (e.g. `fix-comment-1`) no longer 400 on comment PATCH/DELETE. Traversal and non-conforming IDs are still rejected.
- 70b9a4c: Kanban drag-and-drop: drag state is now released on every drop outcome, so a drop onto a child row or children zone can no longer leave the board stuck. The drop handler clears the drag context in a `finally` (a rejected/ignored drop counts too), the window-level `dragend` cleanup also strips leftover `dragging`/`dnd-*` classes from the DOM, tree child rows register their drag source before touching `dataTransfer` and clear their own drag marker on `dragend`, and a rejected reparent in the detail-panel relations tree releases the drag session instead of leaving it latched.
- Kanban card children toggle reworked: the child-count chip sits at the end of the card footer and morphs into a chevron on hover or focus, pointing up while the tree is expanded. The floating chevron at the card's bottom edge is gone. In-progress child rows show a small loading indicator in place of the tree chevron.
- 5574ca7: Kanban board drag & drop: reordering cards in a column now persists the intended order.

  - A column reorder uses the shared `computeReorder` plan, but only the dragged card's `sortKey` was written back — the plan's normalization patches (which assign real keys to keyless siblings) were applied to local state only. Since a task without a `sortKey` always sorts after every keyed task, the dragged card jumped to the top of the column on the next load, so the drop silently did nothing. The reorder now persists the dragged card plus every normalization patch, and a partial failure self-heals by reloading.
  - The same normalization is now applied when a card is dragged out of a parent onto a column background, so it lands at the bottom of a mostly-keyless column instead of jumping above it.

- dfa209b: fix(kanban): anchor a no-neighbour drop to the store max, not the initial constant

  A drag that had no neighbour in its target column — a parented task dropped on
  an empty column, or a task reordered when it is its parent's only child — called
  `computeReorder` with no before/after key. That fell through to
  `generateSortKeyBetween(null, null)`, the store's initial constant
  `0000000001000000`, which another task already owned (`fd1ddc21`), minting a
  cross-column duplicate and pinning the dropped card to the top of its column.

  `computeReorder` now accepts the store's highest key as an append anchor, used
  only when both neighbours are absent; the card, column and tree drop paths pass
  it (`maxSortKey` over the loaded tasks). An empty store still mints the initial
  key, as before. Adds `maxSortKey` to the shared kanban utils and regression
  tests for the empty-column, only-child and mixed-width-fractional cases.

- 830ae8a: Kanban task-details Relations area: PARENTS / BLOCKS / RELATED rows are draggable again.

  `RecursiveChildrenTree` wired a row's drag source through the same `dndActive` flag that decides whether the tree accepts drop intents. The flat relation groups in the detail panel deliberately pass no drop intent, so their rows silently lost the drag source too: no `draggable`, no `dragSession` entry, and a drag started from them could never resolve a target. A rendered row always represents a task, so it is now always a drag source; drop-intent handling stays exclusive to the CHILDREN tree. Task `9cd3f4bb` was the only task in the store whose sole relation is `related`, so it was the one where every relation row was inert.

- 0eceae7: Kanban board: the children tree of a card now starts flush with the card's own content edge. The root level of the tree no longer pays a nesting step — only the levels below it do — so the collapsed tree sits noticeably tighter, while the 14px step between nested levels is unchanged. The detail panel's children tree keeps its root step so its rows stay aligned under the CHILDREN group label, and the depth-8 cap is unaffected.
- bcd5d87: **Kanban drag & drop fix.** Drag & drop could look completely dead on boards with parent-child tasks. The card and children-zone `dragover` handlers resolved the dragged task from the board's card ref alone, so a drag started from the detail-panel relations tree — the one source that registers through the `dragSession` singleton without writing the card ref — never produced a drop intent. The drop then silently fell back to a column status change (or nothing at all). Both handlers now use the same `dragSession.get()` fallback that `handleDrop` already used, and the children-zone handler is no longer gated on board-only `isDragging` state, so the zone stops swallowing the `dragover`.

  Reported as a shipped regression after the previous kanban drop-state release; covered by new `KanbanBoard.session-drag` tests.

- 3a4ba1b: Kanban tree drag & drop reliability: sibling reordering now persists the intended order, and a child nested under another child can be dragged back to the root parent.

  - Reordering siblings computed a `sortKey` around neighbours that had never been reordered, but only the dragged task's key was written. Sibling order falls back to timestamps when a task has no `sortKey`, so the drag appeared to do nothing (or landed in the wrong slot). The reorder/reparent drop now uses the shared `computeTreeReorder` plan and persists its normalization patches too.
  - Dropping an already-parented task on a card centre or a card's children zone was rejected by the single-parent rule, so a grandchild could not be moved back to its root/ancestor parent. Those drops now reparent the task instead of doing nothing.

- Kanban visual polish: columns now highlight clearly on drag-over with the column's accent colour instead of a faint dashed outline, and the children tree renders as an unbroken spine across nested subtrees with aligned status badges.
- 072790d: Add unused-symbol detection and remove dead code.

  Internal only — no runtime behaviour change. The repo previously had no ESLint, so `tsc --noEmit` never flagged unused imports/locals. A single `@typescript-eslint/no-unused-vars` rule now gates unused symbols for `pnpm lint`, unused symbols in the CLI and prototyping sources were removed, and three unreferenced UI files (`Board.tsx`, `TaskCard.tsx`, `TaskList.tsx`) were deleted.

- 7309f08: MCP `update_task` now accepts a `links` array, so an agent can set, replace, or clear a task's parent/relates/blocks links. The field was missing from the tool's input schema, so Zod silently dropped it and `update_task` reported success while the link was never written. The array replaces the task's full link set (pass `[]` to clear), and each entry is validated against the post-replace state with the same self-link, dangling-target, duplicate and cycle checks the `--set-parent` path uses.
- e119486: Move DeleteConfirmDialog to shared @vibeflow-tools/ui/kanban package so both CLI and web use the same radio-list delete confirmation component. Web app re-exports from shared (deletes stale local copy).
- f97ab8d: Task details: the parent relation type label is now plain "Child of" instead of "Child of →". The trailing arrow was redundant next to the target row and read as a stray glyph in the add-link type picker.
- a279c33: Fix a stale `.sortkey-ceiling` sidecar: after `--reindex-sort-keys` (which deletes the sidecar) the next `updateTask` re-seeded the monotonic ceiling from the single task it had just written. When that task did not sort last, the following `tasks --add` minted `thatKey + gap` and landed mid-store instead of appending. `updateTask` now rescans for the true store max via `maxStoreSortKey` when the cache is absent, matching the create path.
- 3e169ab: Auto-assign a `sortKey` when a task is created without one, so tasks created via the CLI, MCP or HTTP API always carry a well-formed column ordering key.
- beb7472: Add `--set-parent <task-id>` and `--no-parent` options to `tasks --edit` for setting, replacing, or clearing a task's parent link (validated: parent must exist, no self-parenting, no cycles).
- 6ec23aa: Rename "Remove" to "Unlink" in task details — unlink only removes parent link (never deletes). Delete children only via the Delete dialog (2 modes: roots / recursive).

## 0.13.0

### Minor Changes

- 7437017: Expand watch notifications + output modes

  - New event types: status, comment, file, priority, description changes
  - New output modes: --json (JSONL stdout), --output <file> (append to file), --webhook <url> (POST events)
  - New --once mode: one-shot poll with gap detection (>1 min old events trigger gap event)
  - State: .vibeflow/watch-state.json (append-only journal, per-consumer cursors, 1-min cap)
  - New modules: watch-events.ts, watch-state.ts, watch-sinks.ts
  - All existing new/moved-to-todo semantics preserved for backward compat

### Patch Changes

- Kanban and overlay annotate task now has Advanced collapsible area where label and priority can be set

## 0.12.1

### Patch Changes

- 6881de6: Fix verify gate: skip enforcement when no baseline.json exists

  Auto-created log-cluster tasks have selector+url but no baseline screenshot. The verify gate now checks baseline.json existence before blocking review.

## 0.12.0

### Minor Changes

> ⚠️ The `MCP server` is experimental and may change without notice.

- 405b3f8: MCP server: streamable HTTP endpoint at `/api/mcp` exposing 10 task tools (list_tasks, get_task, create_task, update_task, claim_next_task, add_comment, attach_file, export_prompt, verify_task, push_tasks). Manifest-driven — new CLI commands are auto-discovered. Auth: loopback-only locally, Bearer token for SaaS. Session management with 30-min TTL.
- 148cd3c: Kanban: new Compact view mode (Board | Compact | List). Compact shows one-line rows across all lanes — no tags, no comment/file counts. Done lane fits cards to screen height with "+N more" indicator. Overlay: add-task dialog now has an Advanced section with tag chips and priority selector.
- c57b423: Verify gate: optional enforcement in Settings > Enforcement. When ON, agents must run `vibeflow verify` before setting status to review. Auto-skips for non-UI tasks. `--skip-verify` flag available as bypass.

### Patch Changes

- ef67d56: Comment edits now broadcast to live UI. File uploads reject reserved filenames (.env, .git\*, .linked.json). Task schema limits enforced (titles 500 chars, descriptions 10K, URLs 2K).
- 7f96921: File upload validation hardened: rejects filenames with leading dots, enforces max length (255 chars), and validates extensions against an allowlist. 24 new tests.
- 074e376: Concurrent task writes now safely serialized via cross-process lock. GET endpoints are side-effect-free. Unified priority sorting across CLI and API.
- 16112b3: Atomic task claim: `--next` now re-checks status inside a lock, preventing double-claims under concurrent access.
- 803ca05: Review gate shared between CLI and REST. PATCH route now filters unexpected fields. Comment and verify requirements enforced.
- cf9dc82: Push dry-run mode, orphan task cleanup, verify cancellation via AbortSignal, serve deduplication.
- 1c3385d: Schema validation now enforces max lengths on task titles, descriptions, URLs, and selectors. Oversized fields are rejected with a clear error instead of being silently stored.
- 405b3f8: Fix file count badge display and changelog button styling in the kanban UI.

## 0.11.0

### Minor Changes

- abbda12: feat(cli): startup banner always shows a localhost URL alongside the LAN IP

  When the server is bound to 0.0.0.0, every user-facing URL in the serve and
  kanban startup banners (Kanban board, Task API, /inject guide, overlay script
  tag, File lines, "Kanban board ready") now prints an aligned localhost
  continuation line. Fixes kanban "request timeouts" when the displayed LAN IP
  is unreachable from the local browser. Output is unchanged when bound to a
  single host.

- 76d664c: feat(verify): page-wide baseline capture and diff

  > ⚠️ The `verify` command is experimental and may change without notice.

  - Capture page-wide baseline at annotation time, store as baseline-page.json
  - Remove baseline from task.json (too large), use file reference instead
  - Enable page-wide diff at verify time (verify-page-diff.json)
  - Add html_query tool for structural HTML changes
  - Back-fill baseline values in verify-all-styles.json for accurate diffs

- c3c3fd7: Show the changelog after updates and add a `vibeflow changelog` command.

  - The update notice in `vibeflow kanban` now prints the newest CHANGELOG section below it; suppress with `--no-changelog`.
  - New `vibeflow changelog [--all]` command prints the latest (or full) changelog to the terminal.
  - Kanban board shows a one-time "What's New" modal after a CLI update and a header **Changelog** button to browse the full changelog at any time.

- adac672: feat(verify): page-wide query system with progressive exploration

  > ⚠️ The `verify` command is experimental and may change without notice.

  Adds page-wide element capture and query tools for agents to explore verify evidence:

  - `vibeflow verify style_diff <id>` — summary of all style changes across the page
  - `vibeflow verify style_query <id> <prop>` — ALL elements where a property changed
  - `vibeflow verify html_query <id> children|text|attributes` — structural changes
  - `vibeflow verify element_info <id>` — element details

  Captures `verify-all-styles.json` with element tree, styles, and structure for every element with classes or data-attributes.

### Patch Changes

- 5881018: Add verified property to tasks with green VERIFIED badge in kanban UI.
- 857d597: feat(verify): add agent evidence tools for targeted style/HTML queries

  > ⚠️ The `verify` command is experimental and may change without notice.

  Adds four new CLI tools that agents can call to explore verify evidence
  without reading all files (~34K tokens → ~7K tokens):

  - `vibeflow verify style_query <task-id> <property>` — query specific CSS property
  - `vibeflow verify style_diff <task-id> [--filter <pattern>]` — get changed properties
  - `vibeflow verify element_info <task-id>` — get element details
  - `vibeflow verify html_diff <task-id>` — get HTML changes

  Also adds tool hints in verify output so agents know what's available.

- d0eceb5: fix(kanban): add vertical scrollbar to lanes except Done

  Lanes now have `overflow-y: auto` so tasks are scrollable when they exceed the viewport height. The Done lane keeps `overflow-y: hidden` since it already limits visible cards to 20.

- fix(kanban): What's New changelog modal scrollbar not working

  The full changelog view (8000+ pixels of content) overflowed the modal without a scrollbar because the scrollable child wasn't constrained by the modal's maxHeight. Fixed by making modal-box a flex column container so children shrink within bounds.

- 9085faf: Add Playwright page HTML, screenshot, and element HTML to verify evidence artifacts.

  > ⚠️ The `verify` command is experimental and may change without notice.

- fix(cli): security hardening — XSS, SSRF, open redirects, config crash protection

  - Sanitize all user data in kanban-template.html with `esc()` and `safeHttpUrl()` helpers; replace `innerHTML=''` clears with `replaceChildren()`
  - Add same-origin guard on kanban file preview to prevent open redirects
  - Validate outbound URL scheme (http/https only) in SaaS client to prevent SSRF
  - Wrap config JSON.parse in try/catch to prevent CLI crash on corrupted config
  - Add SAFETY comments on verified-safe innerHTML usages (renderMarkdown, SVG namespaces)

- 3405e3b: Improve verify command output: show evidence file paths and agent instructions instead of generic "Verification passed". Add verify step to agent workflow instructions.

  > ⚠️ The `verify` command is experimental and may change without notice.

## 0.10.0

### Minor Changes

- 2929354: Add a `vibeflow watch` command that watches the local task store and prints full ticket details whenever a task is newly created or moved back to `todo`.

  Also includes several hardening and consistency fixes:

  - tRPC task-ID inputs now enforce the 30-char hex shape, matching the REST API's `isValidTaskId` guard and blocking path-traversal IDs in file/comment endpoints.
  - `tasks --edit` now resolves a unique partial task-ID prefix to the full ID, consistent with `--get` and `--commit`.
  - The login push preview now handles legacy flat `.json` task files in addition to date-based subdirectories.

- 98ea6a6: Remove the experimental agent-run feature and its supporting packages.

  - Delete the `opencode-telegram-bridge` package.
  - Remove the agent-run API endpoints (`/api/agent/run`, `/api/agent/stop`, `/api/agent/agents`, `/api/agent/models`) and the `models` tRPC procedure from the CLI server.
  - Remove the Agent tab, model/agent pickers, agent queue panel, and multi-select (long-press) mode from the kanban UI.
  - Remove agent/model-related settings keys (`defaultModel`, `perTypeModels`, `defaultModelBug/Research/Task`, `defaultAgent`, `experimentalAgents`).
  - Remove `AgentStatus`/`AgentRun` types and the `getModels`/`getAgents` API methods from `@vibeflow-tools/ui`.

### Patch Changes

- c4b85d4: Add next_actions hints to mutation command JSON output

  - `tasks --add`: returns next_actions with hints to set status and add description
  - `tasks --next`: returns next_actions with implementation workflow hints
  - `tasks --edit --set-status`: returns context-appropriate next_actions
  - `tasks --commit`: returns next_actions to set review status

  Human-readable output shows concise → Next: hint lines.

- 7c49b56: Add semantic exit codes to the CLI. Instead of always exiting with code 1, the CLI now uses purpose-specific codes: 2 for usage/argument errors, 3 for not-found, 4 for auth failures, and 5 for conflicts. Exit code 1 is reserved for general/unexpected errors.
- b03bdc7: Add --dry-run, --fields, and structured JSON error output for agent-friendly CLI
- 9b600ac: Fix the file-upload endpoint documented in `vibeflow --help` and used by the legacy kanban template: the correct route is `POST /api/tasks/<id>/files/<filename>` (path segment), not `?filename=` (query parameter).

  Also document the `vibeflow watch` command and `vibeflow tasks --next` in the CLI help quick reference and README.

- 4a2d8c0: Harden REST API input validation for comments and file uploads to match tRPC validation: add `isValidCommentId` (16-char hex) for all comment endpoints, `isValidFilename` rejecting traversal/control chars for file endpoints, and whitespace-only rejection on comment text.
- d402441: Harden watch command error handling and tRPC input validation

## 0.9.1

### Patch Changes

- 141638a: fix(cli): align tRPC/REST semantics, add router tests, and harden agent API

  - tRPC `tasks` and `searchTasks` now count only non-deleted comments and read file counts from task metadata instead of the filesystem.
  - tRPC `updateTask` now accepts `tags`, `sortKey`, and `branchName` like the REST endpoint.
  - Removed an unused `pageScope` parameter from tRPC `searchTasks`.
  - Kanban multi-select agent runs now use the task/model or configured default model instead of a hardcoded value.
  - WebSocket task upserts now filter deleted comments when computing `commentCount`.
  - Added unit tests for the tRPC router and API validation helpers.
  - Validated task IDs, model names, and agent names in the agent run/stop APIs to prevent option injection.
  - Increased Vitest timeouts to keep the pre-commit suite stable under load.

## 0.9.0

### Minor Changes

- 4dc1975: Add "🎨 Prototyping" option to the overlay page-level right-click context menu when `@vibeflow-tools/prototyping` is installed. Clicking the option opens the variant switcher panel via the `__vf_prototyping` API.

### Patch Changes

- 3e4b441: Add "Hide Vibeflow" and "Disable Vibeflow" to the page-level right-click context menu.

  - "Hide Vibeflow" now appears in the page context menu when the badge is visible (mirrors the badge's own context menu)
  - "Disable Vibeflow" completely removes all overlay activity for the current page session (resets on page refresh)

- ba09800: Cancel multiselect mode when a task is dragged on the Kanban board.
- f4cf385: Add "Disable Vibeflow" option to the corner trigger right-click menu.

  The bottom-right Vibeflow icon button's context menu now shows both "Hide Vibeflow" and "Disable Vibeflow", matching the options already available in the page-level right-click menu. Clicking "Disable Vibeflow" removes the overlay completely for the current session (resets on page refresh).

- a1c2b76: Fix overlay button (corner trigger) not visible on fresh injection after "Hide Vibeflow" was previously used. The hidden state now resets on every fresh page load / bookmarklet injection so the button always appears when the overlay is first mounted.
- 8db8f88: Fix overlay corner trigger rendering off-screen when a position saved on a larger monitor is restored from localStorage. The saved coordinates are now clamped to the current viewport bounds on load, so the button is always visible regardless of screen size changes.
- e015fdc: Improve agent instructions: add --next auto-claim, blocked task escape hatch, structured bug format, and richer research task guidance.
- 38c3da6: Normalize literal `\n`, `\t`, `\r` escape sequences in task titles and descriptions at creation time. This fixes agent-created tasks that pass descriptions via CLI args (e.g. `--description "Line 1\nLine 2"`) which previously stored literal backslash-n instead of real newlines.
- 4e191ff: feat: add Show Vibeflow option to page context menu when badge is hidden

  When the Vibeflow badge is hidden via the corner trigger's right-click menu,
  it was previously impossible to restore it. Now, right-clicking any page element
  shows a "Show Vibeflow" option in the context menu, allowing users to bring the
  badge back.

  The hidden state is also persisted to localStorage so it survives page reloads.

- 4bbe370: fix: silence opencode stderr when not installed

  Add `stdio: "pipe"` to all `execSync` calls for opencode commands in
  `server.ts` and `trpc.ts`. Without this option, the OS "command not found"
  error was written to the terminal each time the Kanban board started and
  fetched models/agents — even though the errors were caught and handled.
  Users who don't have opencode installed should see no output about it.

## 0.8.1

### Patch Changes

- c917033: Increase kanban multi-select long-press timeout to 750ms with drag cancellation

## 0.8.0

### Minor Changes

- 9916d73: Replace select button with long-press multiselect and change default task limit

  - Removed the "Select" button from the kanban header
  - Multiselect is now activated by long-pressing (300ms) any task card
  - Pressing ESC exits select mode
  - A minimalistic indicator (pulsing dot + count) shows when in select mode
  - Changed default task list limit from 20 to 5

## 0.7.0

### Minor Changes

- 8065d50: Use default agent from settings in the agent picker dropdown, pre-selecting the configured default agent when opening the Agent tab.
- 8065d50: Persist overlay burger icon position to localStorage so it appears at the last dragged position after page reload.

### Patch Changes

- 2e7a840: Change CLI console log prefix from [Proto] to [Vibeflow]

  All console.log and console.error calls in the server now use
  `[Vibeflow]` as the prefix instead of the legacy `[Proto]` name.

- 8065d50: Fix kanban agent runs: dispatch webapp agent runs to local CLI server, show agent badge only when agent has actually run (commits exist), add optimistic agent run entry to prevent empty UI on agent start, and ensure board icon container has consistent dimensions for dual mode.
- 8065d50: Remove the agent badge from task cards, list view rows, and detail panel metadata. Agent status badges (running/queued/done) for active runs remain.
- 8065d50: Increase file preview modal max-width from 700px to 1100px for better readability of large screenshots and code previews.

## 0.6.1

### Patch Changes

- 52d796e: Add current git branch name display in kanban header, reorder workflow settings toggles, and fix agent instruction step numbering for createBranch workflow. Also add 'editing' state to collaborative editing event types.
- 52d796e: Improve CLI README with comprehensive command documentation, browser overlay injection methods, prototype writing guide, API reference, and agent integration details.

## 0.6.0

### Minor Changes

- Add agent queue side panel with button in header
- Fix agent run: use positional message instead of invalid --task flag, add agent picker, list agents/models endpoints, align Run Agent button right, sync model/agent live updates
- Implement real agent execution: Run Agent button now spawns opencode with task context via server endpoint. Output streams via WebSocket to the UI. Replaced simulated agent runs with actual opencode process spawning.

### Patch Changes

- Add agent session metadata display: capture tokens, cost, and duration from opencode JSON output and show in AgentTab footer.
- Add minimal agent badge to kanban task cards and detail panel.

  - TaskCard footer now shows a purple "Agent" pill with Bot icon when `task.agent` is set.
  - KanbanListView rows also display the agent badge inline with the title.
  - TaskDetailsTab metadata section includes an "Agent" tile when present.
  - All styles blend with existing badge sizing (font-size 10, compact padding, purple tint).

- Parse opencode JSON events into human-readable text in the agent streaming output.
- Auto-move task to in-progress status when agent run is started
- Auto-select default model in Agent tab so "Run Agent" works without user interaction.
- Add `experimentalAgents` feature flag to gate all agent-related UI features. When disabled (default), the agent tab, agent queue, agent status badges, "Run Agents" multi-select toolbar, and agent settings are hidden from the kanban UI. The flag can be toggled in Settings > Agent.
- Fix agent run: pass full task context, fix model picker dropdown clicks, and sync default model selection between UI and API request.
- Fix agent run: replace fake model IDs with real opencode models, add integration test with WebSocket event verification.
- Fix commit hash display in detail panel: show commit tile when commits array is present even if commit string is absent.
- Fix experimentalAgents flag to properly hide agent UI by default. Changed all gating conditions from `experimentalAgents !== false` (which evaluated to true when undefined) to `experimentalAgents === true`, ensuring agent features are hidden unless explicitly enabled.
- Fix model picker dropdown closing detail panel when selecting a model
- Two fixes for model pickers in the kanban UI:

  1. **CLI kanban now parses tRPC response correctly** — the `/trpc/models` endpoint returns `{ result: { data: { models: [...] } } }` but the CLI API client was expecting the inner shape directly. Now unwraps the tRPC envelope.

  2. **ModelPicker dropdown no longer clipped by modal** — replaced absolute positioning with a `createPortal` that renders the dropdown at `position: fixed` using measured button coordinates. The dropdown now expands upward above the button and escapes any parent overflow clipping.

- Fix sortKey not being accepted when creating tasks via POST /api/tasks, enabling multi-select drag-to-reorder to work correctly.
- Fix web tRPC models endpoint path: `/api/trpc/settings.models` not `/api/trpc/models`
- Move "Press Ctrl+C to stop" hint to the end of kanban startup output so it appears after the agent prompt block.
- Kanban web app now loads models dynamically from OpenCode CLI via tRPC `settings.models` endpoint
- Move agent action buttons from agent tab body to detail panel footer
- Fix multi-select drag to compute sort keys incrementally, preserving relative order of selected tasks.
- Add multi-select drag support: dragging a selected task in select mode moves all selected tasks together.
- Remove AgentQueueBar from kanban UI — the bottom queue bar is no longer shown.
- Settings modal Agent tab now uses the same searchable ModelPicker as the AgentTab task agent picker
- Share agent task formatting between CLI --get and server agent-run endpoint via new `renderTaskForAgent` function.
- Use default model from settings as initial selection in agent tab
- Use default model from settings in Agent tab when no model is explicitly chosen. Fixed state disconnect where "Run Agent" passed empty string instead of the displayed default model. CLI kanban now passes defaultModel to DetailPanel.

## 0.5.1

### Patch Changes

- de759ff: Include agent workflow instructions in agent run context. Previously, `vibeflow tasks --get` printed CLI instructions but the server agent-run endpoint did not include them in the prompt sent to opencode. Now both entry points share the same `renderAgentInstructions()` formatter, ensuring agents always receive workflow rules, settings flags, and critical constraints.
- defc6cf: Fix multi-select drag & drop to preserve relative order of selected tasks. Previously, all selected tasks were appended to the column bottom. Now they are inserted at the drop position with correct sort keys computed from the final arrangement. Added e2e Playwright test verifying the behavior.

## 0.5.0

### Minor Changes

- `tasks --next` now supports combining with `--type`, `--user`, and `--tag` filters to pick the next available todo task matching specific criteria.

### Patch Changes

- Fix detail panel content being clipped instead of scrollable: TaskDetailsTab wrapper now has `flex-shrink: 0` so long task content (large descriptions, screenshots, annotated element text) overflows the pane and triggers the scroll bar instead of being compressed invisibly. Also adds annotated element text display to the legacy HTML kanban template.
- Fix kanban drag-and-drop: tasks no longer jump to the top of a column after being dragged.
- Fix kanban board columns being unequal widths; all columns are now a fixed 280px.
- f88415f: Fix overlay API/kanban URLs pointing to wrong host when used as bookmarklet on non-CLI pages. Detect server origin from `document.currentScript.src` instead of `window.location.host`.
- fix: dragging a task to reorder now only updates the dragged task, not all others in the column

## 0.4.2

### Patch Changes

- Fix task file corruption when multiple processes write simultaneously.
- Fix potential HTML injection via malformed workspace ID.
- Fix soft-deleted comments being permanently lost when edited.
- Fix copilot auth failing silently on some systems.
- Fix logout not fully clearing workspace data.
- Reject invalid task status values instead of silently accepting.
- Fix push command reading tasks from wrong directory in some cases.
- Fix commit hash display showing wrong commits when multiple projects are open.
- Fix stale commit data persisting in task objects.
- Reject unknown settings keys to prevent accidental config corruption.
- Fix XSS vulnerability in markdown link rendering.
- Fix comment ID collisions when multiple users comment simultaneously.
- Fix CLI not running cleanup handlers on login errors.
- Faster task listing by computing counts from memory instead of disk.
- Fix copilot config file readable by other users on shared systems.
- Reject unsupported file types on upload.
- Block cross-origin mutation requests for security.
- Fix potential SSRF via malformed workspace URL.
- Fix screenshots accessible without authentication.
- Fix rate limiting bypass via spoofed X-Forwarded-For header.

## 0.4.1

### Patch Changes

- f88415f: Fix overlay API/kanban URLs pointing to wrong host when used as bookmarklet on non-CLI pages. Detect server origin from `document.currentScript.src` instead of `window.location.host`.

## 0.4.0

### Minor Changes

- a2f86f2: Replace manual version:patch/minor/major npm scripts with Changesets CLI (`@changesets/cli`) for versioning and changelog management. Agents now create `.changeset/*.md` files; the publish script runs `pnpm changeset version` to apply all pending changesets before publishing.
- 44b73b7: Enable tags in the new-task creation form: tags are now editable before saving (previously disabled). Draft tags are stored in panel state and included when the task is created. The task creation API endpoint now also accepts and persists `tags`.
- 360e8ba: Fix remote serving via `--host 0.0.0.0`: kanban browser code now uses `window.location.origin` and `window.location.host` for all API and WebSocket URLs instead of hardcoded `localhost`. CLI startup output now shows the LAN IP as the primary URL when `--host 0.0.0.0` is specified, with local URL shown as secondary.

### Patch Changes

- fe9c8fd: Document the `--next` workflow as the primary AI agent workflow: update kanban command prompt suggestion, CLI README step 3, and website hero/how-it-works section to show `tasks --next` instead of `tasks --status todo`.

All notable changes to `@vibeflow-tools/cli` are documented here.

Format follows [Conventional Commits](https://www.conventionalcommits.org/) → [SemVer](https://semver.org/).

---

## [0.3.2] - 2026-04-24

### Bug Fixes

- add comprehensive error handling to board creation endpoints (workspace.create, workspace.createWithBoard) with detailed logging of input, user ID, and root error cause
- improves debuggability when board creation fails due to database constraints or other issues

---

## [0.3.1] - 2026-04-24

### Bug Fixes

- improve error logging to capture comprehensive diagnostic details: extract full stack traces, error types, and file locations from any error-like value (Error, string, object, arbitrary values)
- GlobalErrorHandler now gracefully handles minimal errors (e.g., single-character messages) and supplements them with context (stack, line number, error name)

### Tests

- add 11 comprehensive unit tests for error extraction logic covering Error objects, strings, objects with message property, null/undefined, and edge cases

---

## [0.3.0] - 2026-04-24

### Features

- require `X-Overlay-Api-Key` header on `GET /api/overlay/tasks` — overlay GET endpoint is now authenticated (breaking: clients must include API key)
- overlay `fetchTasks` now sends `X-Overlay-Api-Key` header when `data-overlay-api-key` is set on the script tag

### Bug Fixes

- fix backspace key in header tag search not removing the last active filter tag
- fix `BETTER_AUTH_SECRET` empty-string bypass (`??` → `||` so empty string correctly falls back to `NEXTAUTH_SECRET`)

### Chores

- fix telemetry config path lazy evaluation — improves test isolation when `HOME` env is overridden

---

## [0.2.1] - 2026-04-24

### Bug Fixes

- fix telemetry config path to use lazy evaluation so tests correctly isolate `HOME` override

---

## [0.2.0] - 2026-04-24

### Features

- inline token search field with `#tag` picker — type `#` to open tag autocomplete dropdown; active tag chips appear as removable pills inside the search box (Proposals 1 + 3 combined)

---

## [0.1.2] - 2026-04-24

### Features

- add `--tag` filter to `tasks` command — filter tasks by one or more tags
- add `--next` flag to `tasks` command — select highest-priority next task automatically
- add `telemetry` command with `--enable`/`--disable`/`--status` options
- collect CLI usage telemetry via PostHog (EU cloud, opt-out, no PII)
- add `--host` flag to `serve` and `kanban` commands for LAN sharing (0.0.0.0 binds all interfaces)

### Bug Fixes

- fix tag sync in CLI kanban detail panel (tags were lost after WS round-trip)
- fix tag add failure (missing DB migration for tags column)

---

## [0.1.1] - 2026-04-10

### Features

- initial kanban board browser UI
- overlay script injection for HTML prototypes
- SaaS API integration (tasks sync, comments, files)

---

## [0.1.0] - 2026-04-01

### Features

- initial release: `serve`, `tasks`, `push`, `auth` commands
- HTML prototype annotation with overlay
- local task management via `.vibeflow/tasks/`
