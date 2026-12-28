# Vibeflow

> **Task management for AI coding agents — with annotation and verification built in.**

[![Vibeflow MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/zorcec/vibeflow/badges/score.svg)](https://glama.ai/mcp/servers/zorcec/vibeflow)
[![Vibeflow MCP on mcprush](https://mcprush.com/badge/vibeflow-mcp/score.svg)](https://mcprush.com/to/vibeflow-mcp?ref=badge)

Vibeflow gives your coding agent sequenced, claimable work: tasks with hierarchy, an atomic `--next` claim, and a review gate with verification verdicts — on a local-first kanban board that stays in your repo. Clicking a UI element to file a ticket with its exact selector, URL, and source location is built in, so visual feedback arrives as structured tasks instead of prose.

🌐 [Website](https://vibeflow.tools) · 📖 [Tutorial](https://vibeflow.tools/tutorial)

![Vibeflow kanban board — a task is dragged from Todo to In Progress](https://www.vibeflow.tools/assets/demo/showcase-hq.gif)

▶ **[Watch the full motion demo (MP4)](https://www.vibeflow.tools/assets/demo/showcase.mp4)**

---

## Why It Matters

AI agents write code fast, but **understanding what to change is slow**. Describing a UI issue in prose wastes tokens and produces wrong fixes.

Vibeflow turns visual feedback into structured tasks:

- **Click any element** → instant task with CSS selector, URL, and source file location
- **Track on a Kanban board** → see everything at a glance, drag between columns
- **Agents implement with context** → no guessing, no wrong elements, no wasted iterations

Perfect for small UI fixes, broken layouts, spacing issues, and anything where pointing is faster than explaining.

---

## Install

Run it once with `npx` — nothing to install:

```bash
npx @vibeflow-tools/cli kanban
```

Or install it globally for day two. This adds the short alias `vf`:

```bash
npm install -g @vibeflow-tools/cli
vibeflow kanban                  # or: vf kanban
```

**Requirements:** Node.js >= 22. Apache-2.0 licensed. No account and no cloud — every task is a JSON file in your repo.

---

## Quick Start

```bash
# 1. Start the local server and open the Kanban board
npx @vibeflow-tools/cli kanban

# 2. Annotate a running app: open http://localhost:3700/inject and drag the
#    bookmarklet onto your bookmarks bar (or use the script tag / console snippet)

# 3. Click elements in your app to create tasks — the CSS selector, URL and
#    source location are captured for you. You can also create tasks on the board.

# 4. Let your agent pick up the next task with full context
npx @vibeflow-tools/cli tasks --next
```

---

## See It in Action

![Vibeflow demo — drag a task to another column, expand a parent task into its children, then open the full ticket](https://www.vibeflow.tools/assets/demo/board-flow-hq.gif)

**Drag tasks across the board** — Backlog → Todo → In Progress → Review → Done. Drag a card to change its status and the
board persists the new column and order, even after a reload. Tag, user and type filters
keep their state while you move work, and every change is written straight to the task
store — so the CLI and your agent see it immediately.

**Break work into a parent / child tree** — Turn an epic into child tasks that keep their own status, priority and history. Expand
the tree inline on the card, or create children from the terminal with
`vibeflow tasks --add --title "..." --parent <id>`. The same hierarchy comes back from
`vibeflow tasks --get <id>`, so an agent can pick up a leaf without losing the parent.

**Get the whole ticket in one panel** — Open any card for the full ticket: status, description, tags, priority, author,
relations (children and related tasks), an activity feed and file attachments. Changes
save automatically, and pasting a screenshot or file anywhere in the panel attaches it
to the task instead of your Downloads folder.

---

## MCP Server

Vibeflow exposes its task tools over MCP, so an agent can read and update tickets
directly. Configure **one server per project**: a server resolves its project root once at
startup and every tool call uses that root, so it cannot write into the wrong project.

**stdio (recommended — no port, nothing to keep running):**

```json
{
  "mcpServers": {
    "vibeflow": {
      "command": "npx",
      "args": ["-y", "@vibeflow-tools/cli", "mcp", "--project", "/path/to/project"]
    }
  }
}
```

`--project` is required: a spawned client's working directory (often your home directory)
is never trusted, and the root is validated before anything is created. Put this config
_with_ the project — `.mcp.json` at the repo root, or your editor's workspace config using
`${workspaceFolder}`.

**HTTP (a server you keep running):**

```bash
vibeflow serve --project ./my-project    # MCP endpoint at /api/mcp
```

Loopback-only until you configure a token. Both transports mount the identical tool set;
only the transport differs.

Do **not** run one global server with a per-call project argument — that is deliberately
not supported. One process serves one root, resolved at startup.

A `type:"Research"` task is refused review with `RESEARCH_REPORT_REQUIRED` until a `.md`
report is attached, and over MCP the way to do that is **`attach_file` with a `.md` filename**
— the gate looks for a `.md` among a task's files, so the name is what counts. There is no
`--report-file` equivalent on this surface; the CLI flag is named in the refusal's
`suggestion` for CLI callers only. A Research task must not carry a verification verdict
(`RESEARCH_VERIFY_NOT_ALLOWED`) — it has no annotated UI to verify.

### MCP results

A tool's result carries its payload as **one JSON document in `content[0].text`** — that holds for
every tool-level success and every tool-level refusal. There are exactly two shapes that are
**not** JSON: a *protocol-level* failure — arguments the tool's own schema rejects, or the name of a
tool that does not exist — comes back as `result.isError === true` with `content[0].text` =
`MCP error -32602: …` and no envelope to parse. So check `isError` first and parse the text as JSON
only when it is absent.

Those two protocol-level failures are told apart by **what the message names**, not by the code —
the SDK reports an unknown tool through the same input-validation path, so both carry `-32602` even
though JSON-RPC reserves `-32601` for "method not found":

| what you sent | the message names | the remedy |
| --- | --- | --- |
| arguments the tool's schema rejects | **the offending field** (`… at title`) | send that field, with the type the schema asks for |
| a tool name that does not exist | **the tool** | read `tools/list`; the name you sent is not one this server exposes |

#### The schema-error class (`-32602`) — no vibeflow code, by design

An input the tool's own schema rejects (`create_task` with no `title`, `attach_file` with no
`contentB64`, `list_tasks` with `limit:-1`) is refused by the **MCP SDK's input validation, before
any vibeflow handler runs**. vibeflow therefore never sees the call and cannot attach a `code` or a
`suggestion` to it. What arrives is:

```
result.isError === true
content[0].text = "MCP error -32602: Input validation error: Invalid arguments for tool
                   create_task: Invalid input: expected string, received undefined at title"
```

Three properties, all deliberate and all load-bearing:

- **It has no entry in the code table below, and never will.** Every code in that table is a vibeflow
  domain code that a handler produced on purpose. `-32602` is the JSON-RPC *invalid params* code; it
  is not a member of vibeflow's vocabulary, and `-32602` will never appear as a row there.
- **It names the offending field** (`… at title`, `… at contentB64`) — the last word of the message is
  the field you got wrong.
- **Its code string is client-dependent, so do not key on it.** Some clients normalise this class into
  a string of their own (the Pi MCP adapter reports it as `call_failed`, for instance). That label
  belongs to the client, not to vibeflow: the same refusal is `MCP error -32602` from a plain JSON-RPC
  client, and greping for one client's label in another's output is how a consumer concludes the
  behaviour differs when it does not.

**Recognise the class by its shape, not by any code string:** a result with `isError === true` whose
text carries an input-validation message naming a field. The remedy is always the same — send the
field it names, with the type the schema asks for. An unknown tool is NOT a member of this class: it
names no field, so the rule above does not match it, and its remedy is a different one (the table
above). Keying on the code alone would put the two in one bucket and send the reader after an input
field when the real mistake was the tool's name.

Because `tools/list` is the only place a client can read the contract *before* it fails, the input
shapes publish a `description` for every field an agent commonly gets wrong — `id` on each task tool
(most take a full id or a unique prefix), the
`setVerify`/`verifyReason` pair, `limit`, `contentB64`, the comment
body, and `filename` (its extension decides acceptance). Read them there; there is no second chance.

Three rules for the JSON case, all of them the CLI's own conventions:

- **A refusal is the CLI envelope.** `{ok:false, error:{code, message, retryable, suggestion?}}` —
  the same shape `tasks --json` writes to stderr, so one parser reads both surfaces. A tool-level
  refusal does **not** set `isError`; it is an ordinary result whose JSON is `{ok:false, …}`.
- **Every refusal carries a `suggestion`, and it means "what to change".** A code tells you which rule
  fired; the suggestion tells you the input that satisfies it. `error.suggestion` is a non-empty string
  on every tool-level refusal — including the generic `catch` wrappers (`LIST_TASKS_ERROR`,
  `GET_TASK_ERROR`, `CREATE_TASK_ERROR`, `UPDATE_TASK_ERROR`, `ADD_COMMENT_ERROR`, `ATTACH_FILE_ERROR`,
  `VERIFY_TASK_ERROR`, `PUSH_TASKS_ERROR`, `CLAIM_TASK_ERROR`) — and it names
  **both** surfaces where the same gate is reachable: the MCP input or tool *and* the CLI flag. A
  shared gate's suggestion is read by the CLI and by MCP `update_task` alike, so a CLI-only
  suggestion is an answer an MCP client cannot act on. (`verify_task` is the one tool that returns
  the CLI verify engine's own codes — `E_NOT_FOUND`, `E_NO_BASELINE`, `E_NO_SELECTOR` and the rest.
  Those codes are unchanged; where the engine attaches no text of its own, the tool substitutes a
  generic recovery line rather than returning a code with nothing to act on.) The one class with no
  `suggestion` is the schema error above, which never reaches a handler.
- **"Nothing to claim" is a success.** `claim_next_task` on an empty board — or with a valid filter
  that matched no task — is `ok` with a payload of `null`, not an error. A claim's payload is the
  `Task` itself, so **an object means a task was claimed and `null` means there was nothing to
  claim**; that is the same answer `vibeflow tasks --next --json` gives with `task:null` and exit 0.
  The `dryRun` preview answers the same way, so a preview cannot disagree with the real call. There
  is no `NO_TASKS_AVAILABLE` code.
- **Non-failures you must know about ride `notices`,** an array of `{code, message}` objects and the
  *same* key the CLI puts on its `--json` success payloads. A notice is a **non-fatal signal, not a
  synonym for partial success** — branch on `code`, never on the array merely being present:

  | code | meaning |
  | --- | --- |
  | `DRY_RUN` | this was a preview; **nothing was written** |
  | `GIT_COMMIT_FAILED` | the task was written, the commit did **not** happen |
  | `GIT_COMMITTED` | informational — the commit **succeeded**; `message` is the sha |

  A `dryRun:true` preview carries `notices:[{code:"DRY_RUN", message:"Task would be updated"}]` (or
  the matching phrase — `Task would be created` / `claimed`, `Comment would be added`,
  `File would be attached`, `Verification would run`); a review transition carries `GIT_COMMITTED`
  with the sha when its auto-commit succeeded and `{code:"GIT_COMMIT_FAILED", message:"…"}` when it
  did not. There is no `steps` key on this surface any more, and no bare string in `notices`. (The
  `warning` string is a different field and never appears here.)

---

## Related Packages

- [**@vibeflow-tools/prototyping**](https://www.npmjs.com/package/@vibeflow-tools/prototyping) — in-app variant switching for React with URL persistence. `npm install @vibeflow-tools/prototyping`
- [**Live kanban demo**](https://www.vibeflow.tools/) — try the vibeflow board in your browser.

---

## Commands

| Command | Description |
| --------- | ------------- |
| `vibeflow kanban [dir]` | Start the server and open the live Kanban board in your browser |
| `vibeflow serve [target]` | Serve HTML files with live annotation overlay, or run API-only task server for existing apps |
| `vibeflow demo` | Boot a populated demo board — no project, no account, no `.git` needed |
| `vibeflow tasks` | List, filter, create, edit, and comment on tasks |
| `vibeflow agents` | The board's agent registry (list/add/promote/remove/front/delegate) plus agent-side helpers (`run`, `chat`, `brief`, `status`) |
| `vibeflow notifications` | The agent-facing feed of what changed (`--filter-*`, `--follow`) |
| `vibeflow verify [args...]` | Verify a task against its baseline snapshot |
| `vibeflow pull [dir]` | Pull the online board into the local task store (additive merge) |
| `vibeflow mcp [--project <dir>]` | Run the MCP server over stdio (spawned by an MCP client) |
| `vibeflow auth` | Log in, out, and check status of the online account |
| `vibeflow setup [target]` | Install this CLI's integration for an agent (pi is ready; claude and codex are planned) |
| `vibeflow openapi [--yaml]` | Print the bundled OpenAPI spec to stdout (no server needed) |
| `vibeflow changelog [--all]` | Show the changelog — latest version by default |
| `vibeflow authors` | Inspect and enrich commit-author attribution in the local task store |
| `vibeflow telemetry` | Manage CLI usage telemetry (opt-out at any time) |

### `vibeflow kanban [dir]`

```bash
vibeflow kanban                   # open Kanban board for current directory
vibeflow kanban ./my-project      # open Kanban for a specific project
```

The Kanban board provides a visual task tracker with drag-and-drop columns, parent/child
task trees, agent status display, and file attachments. Create tasks directly on the
board or import them from annotated prototypes.

### `vibeflow serve [target]`

```bash
vibeflow serve .                  # serve all HTML files in current directory
vibeflow serve dashboard.html     # serve a single file
vibeflow serve -p 4000 .          # custom port
vibeflow serve --no-open .        # don't open browser automatically
vibeflow serve                    # API-only mode — connects to an existing hosted app
```

Serve HTML prototypes with the annotation overlay — click any element to create a task with its CSS selector, URL, and source location.

### `vibeflow tasks`

Full task management from the command line — designed to be agent-friendly.

```bash
# Pick the next task (auto-claims a todo task)
vibeflow tasks --next                             # picks highest-priority todo task
vibeflow tasks --next --type Bug                  # next bug task only

# List tasks
vibeflow tasks                                    # root tasks, newest first (default limit: 20)
vibeflow tasks --all                              # every matching task (there is no "--limit 0")
vibeflow tasks --children                         # include child tasks in the unfiltered listing
vibeflow tasks --search "header overflow"         # fuzzy search, typo-tolerant, ranked by score
vibeflow tasks --json                             # machine-readable JSON output

# Filter
vibeflow tasks --status todo                      # by status
vibeflow tasks --type Bug                         # by type (Task, Bug, Feature, Enhancement, Research)
vibeflow tasks --user dev@example.com             # by AUTHOR — who created the ticket, not the assignee
vibeflow tasks --assignee ana                     # by ASSIGNEE — the agent a ticket is delegated to
vibeflow tasks --mine                             # your own tickets: $VIBEFLOW_ACTOR, else this project's live attach
vibeflow tasks --tag frontend --tag urgent        # by tags (AND matching)

# Get full details of a single task
vibeflow tasks --get <id>                         # supports partial ID prefix

# Create a task, or a child of an existing one
vibeflow tasks --add --title "Fix header" --description "Button overflows on mobile"
vibeflow tasks --add --title "Adjust the tour copy" --parent <id>
vibeflow tasks --add --title "Slice 1" --assignee ana           # delegate at creation (local board)

# Decompose an epic into a shaped, OWNED child (refuses before writing anything)
vibeflow tasks --add --decompose --parent <epic-id> --assignee ana --title "Slice 1" \
  --description "## Outcome
...
## Constraints
...
## Acceptance
...
## Evidence
..."
# each heading on its own line; --parent + --assignee + a todo status are all required,
# and a hosted board refuses --decompose (it cannot set an assignee at creation yet)

# Read one parent's children as ONE report (status, verdict, changed[] per child)
vibeflow tasks --aggregate <epic-id>              # --json prints the SAME object the text renders

# Edit a task
vibeflow tasks --edit <id> --set-status in-progress
vibeflow tasks --edit <id> --title "Updated title" --description "More detail"

# Verification verdict (agent attestation — pass/fail/cannot, one only)
vibeflow tasks --edit <id> --set-verify pass                   # task IS implemented correctly (green badge)
vibeflow tasks --edit <id> --set-verify fail                   # task is NOT correct (amber badge; blocks review)
vibeflow tasks --edit <id> --set-verify cannot --verify-reason "<why>"  # unverifiable here (no badge; reason recorded)
# Research tasks must NOT carry a verdict — they have no annotated UI to verify, and the CLI REJECTS it (RESEARCH_VERIFY_NOT_ALLOWED)

# Mark as review (requires implementation report; annotated URL+selector tasks also need a verdict)
vibeflow tasks --edit <id> --set-status review --set-verify pass \
  --commit-message "fix: header layout" \
  --comment "Fixed the alignment issue by adjusting flex-wrap"

# Claiming: your own tickets first, then the unassigned pool. Someone else's ticket is
# refused naming the holder (ASSIGNED_TO_OTHER) — take it on purpose:
vibeflow tasks --next --override
```

**The result block on review.** A report comment may carry a fenced `json` block —
`{ "done": true, "changed": ["path/to/file.ts"], "blocked": null, "verify": "pass" }`.
`--set-status review` parses it and **warns by name** when it is absent or unusable
(`blocked` must be `null` or a sentence — `""` says blocked and tells nobody why).
Add `--require-result-block` to turn that warning into a refusal in a CI/hook that submits
agent work; a human writing a comment is never blocked by default. Research tasks are
exempt (their `.md` report is the artifact). `vibeflow tasks --aggregate <parent>` is what
reads the block back.

**JSON output (`--json`):** one envelope, one `ok` discriminant. Success writes `{ok:true, …payload}`
to **stdout** — `tasks` → `{ok:true, tasks:[…], hiddenChildren}`, `--get` → `{ok:true, task:{…}}`,
`--add`/`--edit`/`--next` → `{ok:true, task:{…}, next_actions:[…]}`. Failure writes
`{ok:false, error:{code, message, retryable, suggestion}}` to **stderr** and exits non-zero. **Every**
non-zero exit emits that envelope — a refusal that printed prose left a machine consumer with empty
stdout and no code. Under `--json`, stdout is **empty or exactly one JSON document** on every path,
with no exceptions.

**"Nothing to work on" is a success.** `--next` on an empty board — or with a valid filter
(`--type Bug`, `--tag`) that matched no todo task — writes
`{ok:true, task:null, next_actions:[]}` to stdout and exits **0**. The key set is the same as a
successful claim's, so `task === null` is the branch: a claimed task is always an object. A filter that
matched nothing is the *same* situation as an empty board, not a special case. Without `--json` the
sentence `No todo tasks found. Nothing to work on.` and exit 0 are unchanged. The MCP tool
`claim_next_task` answers the identical situation the same way — see below. (This reverses an earlier
ruling that printed the sentence under `--json`; `NO_TASKS_AVAILABLE` no longer exists.)

`--user` is the exception and always was: `tasks --next --user …` refuses with `E_USAGE` (exit 2)
rather than reporting an empty board, because the filter is validated against a candidate-author list
that `--next` does not build. That refusal is pre-existing behaviour, unchanged by the empty-board
success above.

One code per meaning:

| code | meaning | retryable |
| --- | --- | --- |
| `E_USAGE` | a bad flag value, or an impossible flag combination (e.g. `--report-file` without `--set-status review`, `--edit` with no id and nothing to edit, `--parent` on the online board) | no |
| `TASK_NOT_FOUND` | the task or parent task does not exist (same code as the MCP tools) | no |
| `E_NOT_FOUND` | something else is missing, e.g. the `--report-file` path | no |
| `E_BACKEND_UNAVAILABLE` | a call to the online backend failed — `retryable: true` only when the host was unreachable | only when unreachable |
| `E_NOT_AUTHENTICATED` | no token, or the session was rejected (HTTP 401/403) | no |
| `E_COMMENT_SAVE` | the task was written but requested text was NOT saved: the `--comment`, **or** the `--verify-reason` of a `cannot` verdict | no |
| `GIT_COMMIT_FAILED` | in `error.code` nothing was committed; in `notices[].code` the task WAS written and only the commit did not happen | no |
| `REINDEX_WRITE_FAILED` | `--reindex-sort-keys` planned `sortKey` writes and wrote NONE — no task file was changed | no |
| `REVIEW_COMMENT_REQUIRED`, `COMMIT_MESSAGE_REQUIRED`, `BRANCH_REQUIRED`, `VERIFY_REQUIRED`, `VERIFY_FAILED_ATTESTED`, `VERIFY_REASON_REQUIRED`, `RESEARCH_REPORT_REQUIRED`, `RESEARCH_VERIFY_NOT_ALLOWED` | review-gate refusals (see `vibeflow tasks --edit --set-status review`) | no |

Codes are **scoped per command**, not global: `TASK_NOT_FOUND` on `tasks` means "no such task",
while `E_NOT_FOUND` on `tasks` means "no such FILE" (e.g. `--report-file`), and the two surfaces have
their own schemes. Read the code from the command you called.

This table is the **domain-code vocabulary** — every row is a refusal a vibeflow handler produced on
purpose, and every one of them carries a `suggestion` saying how to correct it. The schema-error class
is deliberately **absent**: an input the tool's own schema rejects is refused by the MCP SDK before
any handler runs, so it has no vibeflow code and no `suggestion` — see *The schema-error class
(`-32602`)* above for how to recognise it.

`notices` is the CLI's structured field for **non-fatal signals the caller should know about,
discriminated by `code`** — it is *not* a synonym for "partial success", and the array being present
does not by itself mean anything went wrong. On a success payload it is an optional array of
`{code, message}`, absent on a clean run:

| code | meaning |
| --- | --- |
| `GIT_COMMIT_FAILED` | the task was written and only the post-review auto-commit did not happen |
| `REINDEX_INCOMPLETE` | the sortKey re-keying landed but its post-assert did not pass |
| `SET_STATUS_DONE` | a policy note: agents should mark work `review`; only a human marks a task done |
| `RESEARCH_NO_IMPLEMENT` | a Research task has no implementation to hand over |
| `ALREADY_IN_PROGRESS` | the task was already in-progress; nothing changed |

The array is always an array (never a bare object, never a plural `notices`/`warnings` split). The
local `--edit` path emits all of them; the online `--edit` path can only reach `SET_STATUS_DONE` (the
rest are decided against the LOCAL task file, which an online board has no equivalent of) — so read
`notices` as "an array that may or may not be there", never as a fixed set of codes. The MCP surface
also uses the name, for the same concept plus two of its own: `DRY_RUN` and `GIT_COMMITTED`, which the
CLI never emits (the CLI says nothing when a commit succeeds). See [MCP results](#mcp-results).

`warning` is a **different** field, and it is per-surface — a bare string everywhere, with a different
meaning on each of the two surfaces that have one:

- the **online board's** server-passthrough string on the online `--edit` payload, and
- the **verify surface's** capture-truncation note on a page-wide `vibeflow verify <id> <tool>
  --json` result (`truncated:true` results carry a `warning` explaining the partial view).

So `warning` is never an object and never means "partial success": a consumer that branches on
`notices[].code` can never trip over it.

`tasks --commit --json` also carries **`autoPush: {attempted, ok, error?}`**. The auto-push runs in
BOTH modes — `--json` suppresses its progress lines, never the push — so this is how its outcome
reaches a machine consumer instead of as prose. `attempted: false` means there was nothing new to
push: a linked existing commit, or `autoPush` turned off in settings. A failed push is still
`ok:true` and exit 0, because the commit itself landed; a failed push can be retried separately.

**Breaking as of 0.18.0:** `tasks --json` used to return a bare array, `--get --json` a flat object,
success payloads carried `success:true` instead of `ok:true`, and an auto-commit failure exited 1
even though the task had been written. The local notice field is `notices` (an array), not `warning`.

`vibeflow verify <id>` only collects page-health evidence (the element resolves, no new console errors); it does not set a verdict. The agent judges correctness and attests with `--set-verify` when it moves the task to review — `pass` (implemented correctly), `fail` (not correct — blocks review), or `cannot` with `--verify-reason` (unverifiable here, recorded in the task's activity).

**Task types:** Task · Bug · Feature · Enhancement · Research  
**Task statuses:** backlog → todo → in-progress → review → done  
**Priorities:** Critical · High · Medium · Low

**Synced store safety:** the `.vibeflow` store is git-tracked and syncs across
machines — never `git add -A` it with an unresolved merge. A task file that
still contains conflict markers (`<<<<<<<` / `=======` / `>>>>>>>`) is
unparseable, so the CLI quarantines it and the task silently vanishes from
every listing. The rule: resolve the merge, pull, verify, then add. The
pre-commit hook runs `pnpm check:store` (every `.vibeflow/tasks` JSON file
must parse and contain no conflict markers, failing with the offending
paths), and `tasks --normalize` reports unparseable and quarantined records
loudly instead of dropping them. A quarantined record is never silent
either: `pull`, `list`, and `push` each emit one warning per run with the
count and the first reason (on stderr and, under `--json`, in the envelope's
`notices`) — a warning, not a failure, so the exit code stays 0.

### `vibeflow agents`

The board's agent registry — the rows the **Team** panel lists — plus the
agent-side helpers. An agent is a durable board row (ADR-0008): `name` is the
identifier chat and delegation resolve, one member owns the **front door**, and
presence is computed at read time (never stored).

**The local team is one orchestrator + one worker** (ADR-0009). A third row on a
local board is refused with `LOCAL_TEAM_FULL`, whose message names both the cap
and the way out — remove a row, or run a bigger team on the online board at
`https://app.vibeflow.tools`. The cap refuses an *addition* only: a registry that
already holds more rows keeps and lists every one of them. The hosted board has
no cap.

```bash
vibeflow agents list                              # rows, who is live, the front door
vibeflow agents add --name Ana                    # register a worker
vibeflow agents add --name Boss --role orchestrator --notify on
vibeflow agents promote Ada                       # front door (demotes the current
                                                  # orchestrator in the same write)
vibeflow agents model Ada opencode-go/mimo-v2.6-flash  # per-agent model; --clear = harness default
vibeflow agents delegate <task-id> --to Ana --brief "Only touch core/agents."
vibeflow agents remove Ana                        # manual, inactive agents only
vibeflow agents front                             # show the front door
vibeflow agents front "Ana"                       # seed one before any agent exists
vibeflow agents brief --set "This board is the v0 API…"   # standing instructions
vibeflow agents status "reproduced the port bug"  # free-text, in-memory only
```

Notes that are not obvious from the flags:

- `agents add --notify` follows a **by-role default** — a new worker is created
  muted, a new orchestrator woken — and an explicit `--notify on|off` wins in
  both directions.
- `agents run` / `agents chat` with `--name` **register the row on attach**, so
  you do not have to `agents add` first. An auto-created row is always a worker;
  the front door stays a human decision (`agents promote`). See
  [Put this terminal on the board](#put-this-terminal-on-the-board-and-forget-it).
- `agents remove` asks the board whether the target is streaming before deleting
  it. With **no board running** it refuses (nothing was removed) and names
  `--force` as the deliberate override that can delete a live agent.
- `agents delegate` writes the ticket — assignee, plus `## Brief` when `--brief`
  is given — and never moves status: claiming is the assignee's act.
- `agents status` publishes free-text onto the caller's own live follower row.
  Since the header's Watching popover was removed (`g0m65q4f79wpmvoj9dbooyte`)
  no board view renders it, so treat it as a debug aid, not a product surface.

Default output on a board with no agents — the whole first-run experience:

```console
$ vibeflow agents list
Board: local — this project is its own board
No agents registered on this board.
  Add one:  vibeflow agents add --name <name> [--role orchestrator]
```

And the third row on a local board:

```console
$ vibeflow agents add --name Third
✗ This board runs a local team of one orchestrator + one worker (2 agents), and it is
  full. Existing agents stay listed — remove one with `vibeflow agents remove <name>`
  to make room, or run a full team on the online board at https://app.vibeflow.tools.
```

### `vibeflow notifications`

The agent-facing feed of what changed on the board — `create` / `update` /
`claim` / `comment` / `verify` events newer than a timestamp.

```bash
vibeflow notifications                            # newest 50 (--limit, max 200)
vibeflow notifications --since <nextTs>           # at/after the previous answer's nextTs
                                                  # (inclusive — dedupe on id)
vibeflow notifications --json                     # one object per line under --follow
vibeflow notifications --follow --exec ./agent    # events streamed into the command's stdin
vibeflow notifications --local                    # read .vibeflow/notifications.jsonl directly
vibeflow notifications --online                   # read the linked board's feed
```

**Filters** — six dimensions, all repeatable (repeats are OR within a dimension,
and a value whose first character is `!` **excludes** instead): `--filter-taskId`,
`--filter-type`, `--filter-actor`, `--filter-mention`, `--filter-status`,
`--filter-taskType`.

Precedence, per dimension: `--filter-*` flags > project
`.vibeflow/notifications-filter.json` > user `~/.vibeflow/notifications-filter.json`
> the board's setting for this agent > the shipped default. `--no-filter` (alias
`--filter-reset`) ignores *every* layer for one run — the dimension flags above
still apply. `vibeflow notifications filter` shows, sets and clears the follower's
own filter without hand-editing JSON, and says where each dimension came from.

```console
$ vibeflow notifications --local --filter-type task.comment
19:52:49  task.comment  3408d5b13b4b9544306fa07f46cf62  Implemented it, all good.
nextTs: 2026-12-13T19:52:15.584Z
filters: type=task.comment · 13 events in window, 3 delivered, 10 filtered
```

Every answer carries `nextTs` (pass it back as `--since`) and the `filters:` line;
a feed that matched nothing prints `no notifications` and the same two lines.

### `vibeflow telemetry`

```bash
vibeflow telemetry              # show current status
vibeflow telemetry --disable    # opt out of usage tracking
vibeflow telemetry --enable     # opt back in
```

No PII is ever collected. User identity is hashed.

**What is collected.** One `command_run` event per invocation with a small,
coarse property set:

- `command` — the top-level command (`tasks`, `serve`, `kanban`, …)
- `subcommand` — the mode within a command that has one: `tasks` emits
  `list` / `get` / `add` / `edit` / `next` / `reindex`, `serve` emits `api`
  (API-only task server) or `prototype` (an HTML target was given)
- `from_status` / `to_status` — on `tasks --edit` only: the task's status
  before and after the edit, drawn from
  `backlog | todo | in-progress | review | done`, so status transitions are
  queryable as a funnel

Never collected: task ids, titles, descriptions, file paths, selectors, URLs,
or any other task content.

---

## Browser Overlay

The overlay is a Shadow DOM panel injected into any page — HTML prototypes or live apps:

- **Click-to-annotate** — click any element to open a task form, pre-filled with CSS selector, URL, and source location
- **Task sidebar** — lists open tasks with status badges; click to jump to the annotated element
- **Task indicators** — numbered markers on annotated elements
- **Real-time sync** — over WebSocket with live file watching
- **Screenshot capture** — attach screenshots to tasks via the overlay
- **Dark theme** — polished dark UI, no configuration needed
- **Keyboard shortcut** — `Alt+A` to toggle annotation mode
- **CSP-safe injection** — bookmarklet bypasses `script-src` restrictions

### Injection Methods

The overlay can be injected into any page three ways:

| Method | Best for | CSP-safe |
| -------- | ---------- | ---------- |
| **Bookmarklet** (recommended) | Any page, including production apps | Yes |
| **Script tag** | Pages you control the HTML of | No |
| **DevTools console** | Quick one-off sessions | Yes |

Visit `/inject` on your running server for ready-to-use bookmarklets and snippets.

---

## How It Works

```
You browse your app  →  click to annotate  →  task created with context
          ↑                                         ↓
    browser reloads  ←  agent implements  ←  vibeflow tasks --next
```

1. **Overlay** — embed the bookmarklet or script into your app, click any element to annotate
2. **Kanban** — open the board to see all tasks at a glance, create new ones directly
3. **Tasks** — `vibeflow tasks --next` picks the highest-priority task with full context for your agent
4. **Iterate** — agent implements, browser reloads, annotate again

---

## Agent Integration

Vibeflow tasks are formatted for AI agents with full context:

- **CSS selectors** — exact element targeting, no guesswork
- **Source locations** — file, line, and column where the element is defined
- **Screenshots** — visual context attached to tasks
- **Comments** — threaded discussions on each task
- **File attachments** — research reports, specs, and reference materials
- **Git commits** — changes linked back to tasks via `[proto:task-id]` in commit messages

Agents can also run directly from the Kanban board via `POST /api/agent/run`, which spawns [opencode](https://github.com/opencode-ai/opencode) with full task context.

### Put this terminal on the board, and forget it

```sh
vibeflow agents run --name Ana
# registered Ana (worker) — the board lists it now · local board · view-only (stream.input off) · pid 41233 · Ctrl-C to stop
vibeflow agents run --name Ana      # again: nothing new, and it says so
# attached as Ana · local board · view-only (stream.input off) · pid 41234 · Ctrl-C to stop
```

`agents run` is the attach you start once and stop thinking about: it presents
`Ana` on the board — **registering the row when the board does not know the
name yet**, so there is no separate "add the agent in the Team panel" step —
holds the same agent socket `agents chat` opens, prints **one** line of state,
and exits **0** on Ctrl-C or `SIGTERM` with nothing left behind — the socket
closes, the board lists the agent as offline, and the project's attach lock is
released, so the next start is accepted immediately.

An auto-created agent is always a **muted worker**: the front door is a human
decision (`vibeflow agents promote`), and a worker is woken by its own tickets,
not by the board feed. Attaching to an agent the board already knows never
touches its `role` or `notify` — only the reported harness/version is refreshed,
so drift is visible instead of stale. The line always says which of the two
happened, and never both.

**Your identity comes from the attach.** A command that acts as *you*
(`tasks --mine`, `tasks --next` / `claim_next_task`, `steer_agent`) resolves one
board identity, from two sources in this order:

| # | source | when |
| - | ------ | ---- |
| 1 | `env` | `VIBEFLOW_ACTOR` is set — the explicit choice, and it always wins |
| 2 | `attach` | this project has a **live** attach and its lock names one agent (`.vibeflow/pi-extension.lock`) |
| 3 | — | neither: the command refuses (`MINE_REQUIRES_ACTOR`, `STEER_REQUIRES_ACTOR`) rather than answering with the whole board |

So a worker that attached as `Ana` can run `vibeflow tasks --mine` in another
shell without exporting anything — and the answer says which source named it,
because an inherited identity must be traceable rather than mysterious:

```sh
vibeflow tasks --mine
#   Total: 2 | ... | Done: 0 · identity: attach
VIBEFLOW_ACTOR=bo vibeflow tasks --mine
#   Total: 2 | ... | Done: 0 · identity: env
vibeflow tasks --next
#   identity: attach — claimed as Ana, the live attach in this project (VIBEFLOW_ACTOR is unset, so the attach named this process).
```

A **stale** lock is not an identity: a crashed attach or a rebooted box leaves a
file whose pid is dead, and it is ignored (step 3 refuses). An attach started
**without** a name writes a per-process alias (`pi-1479`, `cli-1479`) — that
names no row and is never used as a board identity either.

It is not a daemon and it does not spawn a harness: your shell already is the
supervisor. `--quiet` prints nothing, `--json` carries the same sentence in one
document, and `--input on` is the only way to let board members type into the
session (the project's `stream.input` decides by default, and that default is
off). One agent per project: a second `agents run` refuses
`STREAM_EXTENSION_ATTACHED` naming the one already attached — `--force` attaches
anyway with a **different** `--name`, without stealing the first agent's claim;
the same name stays refused (`AGENT_ALREADY_LIVE`), because one name is one agent.

`--role orchestrator` is only used when `--name` registers a NEW row; `--board
<id|dir>` presents on another board this project points at; `--local` /
`--online` choose which board (the default follows the project's own link).

The registration obeys the local cap: on a local board that already holds one
orchestrator and one worker, `agents run --name <new>` refuses `LOCAL_TEAM_FULL`
and nothing attaches.

**Parallel agents need their own trees** (`--worktree`, ADR-0008 workflow §12.1
stage 6). It prints one extra line before the state line, then attaches:

```sh
vibeflow agents run --name Ana --worktree
# worktree: .vibeflow/worktrees/ana · branch agent/ana · created · cd .vibeflow/worktrees/ana
# attached as Ana · local board · view-only (stream.input off) · pid 41234 · Ctrl-C to stop
```

It is idempotent — a returning agent finds its tree and its uncommitted work
intact (`reused`) — and it refuses by name when that path belongs to ANOTHER
agent rather than letting two agents share one tree. `--worktree-clean --name
Ana` removes the tree and **stops there** (no attach), refusing a tree with
uncommitted changes and naming `--force` as the deliberate override; the branch
`agent/ana` is always left behind for review.

### Give the board a brief, so a fresh session starts useful

A board can carry its own standing instructions — what this board is, who the
front door is, which conventions hold. It lives with the board's agent data
(`.vibeflow/agents.json`), so it is authored and edited on the board, not sent
to anyone:

```sh
vibeflow agents brief --set "This board is the v0 API. The front door is Ada.
One route per file; the local twin must answer the same contract."
vibeflow agents brief              # show it
vibeflow agents brief --file notes/brief.md   # long briefs, from a file
vibeflow agents brief --clear      # remove it — new sessions then inject nothing
```

`agents run` injects it **once, at session start**, printed before its state
line, and it carries each agent's own ticket briefs with it — every block
labelled with where it came from, so a confusing instruction is traceable to the
board's brief or to one ticket's `## Brief`:

```
── vibeflow session brief · 2 sources · printed once at session start ──

BOARD BRIEF · from this board's .vibeflow/agents.json
This board is the v0 API. The front door is Ada.

TICKET BRIEF kw31rp8c "Fix the resolver" · from that ticket's own ## Brief section
Only touch core/agents.
── end of vibeflow session brief ──
```

Nothing is written back, so resuming a session prints the same single block
rather than stacking copies. A board with no brief injects nothing at all — no
heading, no placeholder — and `--quiet` prints nothing as usual.

### Stream a running pi session

`vibeflow agents chat` streams an agent that the CLI starts. A **pi** session can
stream itself instead, with no second process:

```sh
vibeflow setup pi        # --force refreshes an older install
```

That writes both halves of the integration into pi's auto-discovery
directory (`~/.pi/agent/extensions/`, or `.pi/extensions/` with `--project`):
the notifications follower **and** the streaming session file
(`vibeflow-pi.js`). The follower alone only produces a roster row with
nothing behind it — a row the board correctly refuses to click.

Alternatively, register just the streaming file by hand in
`~/.pi/agent/settings.json`:

When pi starts inside a directory with a `.vibeflow/`, the session registers on
the board's roster as a live agent, and its chat (opened from the board's
**Team** panel — the header shows one chip only for a chosen front door) is
bound to that session: input goes into the session you already have, not into a
new one. Register the session's name first (`vibeflow agents add --name <name>`,
or start it with `VIBEFLOW_ACTOR=<name>`), because the panel lists board agents,
not raw feed followers.

Defaults, all opt-*out*:

| Setting (`.vibeflow/config.json`) | Default | Meaning |
| --- | --- | --- |
| `stream` | on | `"stream": false` disables the extension for this project |
| `stream.extension` | on | object form of the same switch |
| `stream.input` | `"off"` | `"on"` lets board members type into the session |

`VIBEFLOW_PI_EXTENSION=off` disables it for a single run without editing files.
While a pi session streams a project, `vibeflow agents chat` refuses with
`STREAM_EXTENSION_ATTACHED` — two agents for one session is never what you
meant. Pass `--force` if it genuinely is.
A session started with `pi --mode json` or `--mode print` never attaches. The
extension does nothing at all when the project has no `.vibeflow/`, when the
project has no board port yet (`vibeflow serve` publishes one into
`.vibeflow/config.json`), when the board is unreachable, or when the project
is linked to a board this CLI is not pointed at — pi keeps working in every
one of those cases, and says which on stderr (`[vibeflow] pi extension
inactive: …`).

Verified against `@earendil-works/pi-coding-agent` 1.5.0.

## Agent hooks

One hook file per TOOL (`tasks.after.mjs`, `kanban.after.mjs`,
`create_task.before.mjs`, …) covering every CLI command and all 18 MCP
tools — see the tool key table in `docs/agent-hooks.md`. Hooks are child
processes only — never in-process. Before-hooks gate writes (fail-closed);
after-hooks whisper instructions into the agent prompt (fail-open) on a 2 s
per-invocation deadline.

Three deterministic filename modes, chosen by extension only (no auto-detection):

- `<tool>.before.mjs` / `<tool>.after.mjs` — stdio protocol: the CLI writes one envelope JSON to stdin, the hook prints `{instructions: "..."}` or `{}` to stdout.
- `<tool>.before.hook.mjs` / `<tool>.after.hook.mjs` — module adapter: `export default` a function (async OK) that receives the full envelope as its ONE argument and returns the result. A packaged loader owns stdin/stdout in this mode — reading stdin or writing protocol output from module code is unsupported.
- `<tool>.before.hook.mts` / `<tool>.after.hook.mts` / `<tool>.before.hook.ts` / `<tool>.after.hook.ts` — TypeScript module adapter: the same loader path, type-stripped on import. Erasable syntax only (annotations + `import type` are erased; no enums, no namespaces, no JSX, no tsconfig paths, no transpilation). A runtime without type stripping refuses the hook loudly.

Precedence per `(tool, phase)`: project `.vibeflow-hooks/` beats global `~/.vibeflow/hooks/` beats shipped defaults (read in place from the installed package — `~/.vibeflow/hooks/defaults/` is obsolete). The first level with any file wins; two or more files at the same level is a configuration error (`HOOK_CONFIG_CONFLICT` — no hook runs, no fallback to a lower level). Only `*.mjs` and `.hook.mjs`/`.hook.mts`/`.hook.ts` execute; `.js`/`.cjs`/bare-`.ts`/`.mts` are refused loudly; `VIBEFLOW_HOOKS=0` disables all hooks.

```js
// .vibeflow-hooks/tasks.after.hook.mjs
// @ts-check
/** @type {import('@vibeflow-tools/cli/hooks').HookAfterHandler<'task.update'>} */
export default async (envelope) => {
  return { instructions: `saw ${envelope.activity} (${envelope.payload.taskId})` };
};
```

Typed authoring ships as type-only declarations (`@vibeflow-tools/cli/hooks` — no runtime API; `.hook.ts` files `import type` them and the imports are erased before resolution). If the CLI itself is installed globally, still add it as a local dev dependency so editors resolve the types:

```bash
npm install --save-dev @vibeflow-tools/cli
```

Trust is code-execution permission, not a sandbox: project hooks prompt once per entry-file hash (non-TTY refuses by design; `VIBEFLOW_TRUST_HOOKS=1` bypasses explicitly), and the hash covers the entry file only — not its imports. The child reads with your HOME, files, and network available.

## API

A REST API and tRPC router are available at `http://localhost:3700` for integrations and the browser overlay. Key endpoints:

- `/kanban` — live Kanban board
- `GET/POST /api/tasks` — list and create tasks
- `GET/PATCH/DELETE /api/tasks/:id` — manage individual tasks
- `GET/POST /api/tasks/:id/comments` — task comments
- `GET/POST/DELETE /api/tasks/:id/files` — file attachments
- `POST /api/agent/run` — spawn an AI agent for a task
- `/inject` — overlay injection helper page

See [src/server/server.ts](https://github.com/zorcec/vibeflow/blob/main/packages/cli/src/server/server.ts) for the full API.

---

## Contributing

```bash
pnpm install          # install dependencies
pnpm build            # build CLI
pnpm test             # behavioral unit tests
pnpm test:integration # integration tests (verify flow across a temp project)
pnpm test:e2e         # end-to-end tests
pnpm test:browser     # Playwright browser tests (kanban board, overlay)
pnpm test:coverage    # behavioral unit coverage report (no gate)
pnpm test:coverage:e2e  # unit + e2e coverage MERGED (see below)
```

`test:browser` needs a browser once: `npx playwright install chromium`.

### Required checks for a change

Each suite is reachable only through its own script — no script runs the
others — so a green `pnpm test` says nothing about e2e, integration, or
the browser suite. Before you commit a change, run all of them:

| Command | What it covers |
| --- | --- |
| `pnpm run lint:symbols` | ESLint over `packages/*/src/**` |
| `pnpm --filter @vibeflow-tools/cli run lint` | `tsc --noEmit` |
| `pnpm run test` | behavioral unit (no mocks, no pure-helper logic tests) |
| `pnpm run test:integration` | integration (verify flow) |
| `pnpm run test:e2e` | end-to-end (CLI spawned as a child process) |
| `pnpm run test:browser` | browser (Playwright) — **required for any UI change** |
| `pnpm run build` | tsup bundles for the shipped CLI |

The first three plus `build` are what the pre-commit hook runs. Integration,
e2e, and browser are not in the hook, so nothing but this list will tell you
they were skipped.

`test:coverage` reports what the in-process behavioral unit tests execute (thresholds are 0 after the logic/mocked unit suite was removed). That is not the whole
story for this package: `src/index.ts` is almost entirely command dispatch, and the
commands are exercised by the e2e suite, which spawns the CLI as a **child process** that
v8 coverage cannot follow — so `src/index.ts` sat at ~16% lines while hundreds of e2e
assertions ran through it. `test:coverage:e2e` fixes the measurement: it builds a
sourcemapped, unminified CLI into `.coverage-cli/` (the shipped bundle is minified and its
source maps are deleted, so it cannot be attributed back to `src/**`), runs the e2e suite
against it with `NODE_V8_COVERAGE`, converts and remaps the child counters, and merges them
with the unit counters **by source position** into `coverage/merged/` (text, json, lcov). It
prints the unit-only / e2e-only / merged numbers for `src/index.ts` on stdout. The merge
toolchain is already present as a transitive dependency of `@vitest/coverage-v8`; nothing
was added to `package.json`.

---

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) — see [NOTICE](https://github.com/zorcec/vibeflow/blob/main/NOTICE) for third-party attributions.
