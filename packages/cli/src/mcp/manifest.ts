/**
 * MCP Tool Manifest
 *
 * Single source of truth for all MCP tools.
 * Maps CLI commands/flags to MCP tool definitions.
 */
import type { z } from "zod";
import type { AnySchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { McpToolDeclaration } from "@vibeflow-tools/api-core";
import type { OperationContext, OperationResult } from "../core/operations.js";
import {
  ListBoardsInput,
  ListTasksInput,
  ListAgentsInput,
  DelegateTaskInput,
  SteerAgentInput,
  GetTaskInput,
  GetProjectInput,
  CreateTaskInput,
  UpdateTaskInput,
  ClaimNextTaskInput,
  AddCommentInput,
  AttachFileInput,
  GetFileInput,
  GetNotificationsInput,
  VerifyTaskInput,
  PullInput,
  StartKanbanInput,
  GetIntegrationGuideInput,
  listBoards,
  listAgentsOp,
  delegateTask,
  steerAgent,
  listTasks,
  getTask,
  getProject,
  createTask,
  updateTask,
  claimNextTask,
  addComment,
  attachFile,
  getFile,
  getNotifications,
  verifyTaskOp,
  pullFromBoard,
  startKanban,
  getIntegrationGuide,
} from "../core/operations.js";

// ── Manifest Types ─────────────────────────────────────────────────────────

export interface ToolManifest extends McpToolDeclaration {
  /**
   * The full input schema, pre-strictified. The server registers this (not
   * `input`) so an unrecognized field is REFUSED with -32602 instead of
   * silently stripped — the CLI fails `unknown option`, the MCP surface
   * must give the same signal (parity contract 83159002, ticket 48c89cc8).
   * `input` (the shape) stays for introspection (drift/parity tests read it).
   */
  schema: AnySchema;
  run: (
    ctx: OperationContext,
    input: unknown,
  ) => Promise<OperationResult<unknown>>;
}

// ── CLI Surface Classification (G1) ──────────────────────────────────────

/**
 * Deliberate gaps in the CLI⇄MCP parity contract (G1, tests/unit/mcp/drift.test.ts).
 * The gate holds BOTH directions:
 *   - every registered command (including subcommands, keyed by space-joined
 *     path) must be referenced by some tool's `cliRef.command` OR listed in
 *     `commands` with a reason;
 *   - every flag of a mapped command must be declared by that tool's input
 *     schema (the flag's dashed field) OR listed in `flags` with a reason;
 *   - every entry must still resolve to a real command/flag and carry a
 *     reason long enough to say something — a bare key is rejected.
 * The reverse direction (cliRef → live CLI) is checked by the same file.
 */
export interface CliSurfaceClassification {
  /**
   * Commands with no wholly-exposing MCP tool (or only a partially exposing
   * one — see kanban/status). Subcommands are keyed by space-joined path,
   * e.g. "auth login".
   */
  commands: Record<string, string>;
  /**
   * Flags no tool input schema declares as a field, keyed "command --flag".
   * Two kinds, and the reason says which: genuinely unexposed flags, and CLI
   * spellings whose capability lives in the schema under a different field
   * (selectors like --edit, arrays like addLinks, camelCase like timeoutMs).
   */
  flags: Record<string, string>;
}

export const intentionallyNotExposed: CliSurfaceClassification = {
  commands: {
    agents:
      "agent-facing helpers for the board's agent registry and its presence rows; its `status` command writes the agent's own free-text status onto the follower's subscriber identity over HTTP — a liveness-scoped side-call from the agent's own session, not a task operation an MCP client performs on a task",
    "agents status":
      "sets or --clears the status published for THIS agent's live follower on the subscribers roster: it refuses E_USAGE unless the caller's own follower is registered, never refreshes the row's liveness clock, and dies with the row at the heartbeat TTL — so the writer must be the agent's own CLI session, never a remote MCP call speaking for another agent's follower. No board view renders this line today (the header's Watching popover that did was removed, ticket g0m65q4f79wpmvoj9dbooyte): the value is published on the route, not painted on the board",
    "agents chat":
      "attaches THIS machine's terminal to the board as a streaming agent and starts a fresh pi session per chat; a remote MCP caller has no session to stream and no terminal to keep alive, so the socket must be owned by the agent's own CLI process",
    "agents run":
      "the start-and-forget ATTACH for one machine: it presents a registry name, holds the SAME chat/stream socket `agents chat` opens, and owns this project's one-attach lock and its own signal handling. An MCP caller has no terminal to attach and no process to keep alive, so the socket and the lock must belong to the agent's own CLI session — and it writes no task state",
    "agents add":
      "REGISTRY GOVERNANCE. Adding an agent decides who may work on this board — owner rule (P0-4): a human adds agents, an agent does not add agents. Exposing it would let any MCP client mint a peer that claims tickets, which is the one capability that must never be delegable",
    "agents model":
      "REGISTRY GOVERNANCE, like adding or promoting an agent: this writes `settings.model` on a board row, deciding which model that agent's harness spawns with. It is a field write on the agent registry, not a task operation — the orchestrator sets its own and its workers' models through the CLI/agent API, never through a new MCP verb (the three-verb decision stands)",
    "agents remove":
      "REGISTRY GOVERNANCE. Removal releases the agent's tickets back to the pool and is refused for a streaming agent, so it must be a human act with the stop-it-first refusal in front of it; an agent removing a peer (or itself when busy) is exactly the unilateral move the rule forbids",
    "agents promote":
      "REGISTRY GOVERNANCE. Promotion moves the board's FRONT DOOR and demotes the incumbent in the same write. Who owns the front door is a board decision a human makes; a tool that lets an agent take it would make 'one orchestrator' a race rather than a rule",
    "agents front":
      "writes this project's front-door SEED into .vibeflow/config.json — a local file that only matters before the registry has an orchestrator, i.e. a provisioning step for the machine's owner, not board state an MCP client acts on",
    "agents brief":
      "AUTHORING, not delivery. The board brief is the standing instructions of THIS board, stored with its agent rows and read at session start (P5-1); this command edits that artifact. It is deliberately not a tool: the brief the tool surface needs is the per-ticket `## Brief` that `delegate_task` already writes, and an MCP client that could rewrite a board's standing instructions would be able to edit the instructions of every agent on it — the same reasoning that keeps `agents add`/`promote` human-only",
    "notifications filter":
      "shows/sets/clears THIS machine's follower filter files (project + user-level) so the follower narrows what it reads; it edits a local file the follower owns and writes no board state, so there is nothing for a remote MCP call to configure — a remote consumer applies its own rule to the window it reads (see `get_notifications`)",
    auth: "canonical online-auth group (login/logout/status) plus the encrypted per-task Playwright auth-state file utilities; credential management, not a task operation",
    "auth login": "device-flow leg of the auth group: interactive browser approval that cannot be driven non-interactively over MCP; credential management, not a task operation",
    "auth logout": "clears the local auth token — local credential mutation, not a task operation an MCP client should trigger",
    "auth status": "prints login state for a human; its --json form is for shell scripts, and no MCP tool needs a synchronous auth probe — get_project reports project context, not credentials",
    authors: "local-only git author enrichment: its `link` leg writes git authorEmails into the git-tracked task store, which must stay a deliberate human action, never something an MCP client triggers remotely",
    "authors link": "binds git authorEmails to task IDs in the local, git-tracked store — a local git write for repo maintenance, not a task operation",
    changelog: "prints the packed changelog; no task state",
    demo:
      "boots a disposable demo board at ~/.vibeflow-demo for a human first run — it seeds a fixed example store and opens a browser; there is no task operation for an MCP client to perform, and start_kanban already covers serving a real project",
    kanban: "only the board SERVER is exposed, as start_kanban/get_integration_guide; the browser-opening and changelog side of the command are not reachable over MCP",
    login: "interactive device-flow authentication; hidden; cannot be driven non-interactively over MCP",
    logout: "clears the local auth token; hidden; local credential mutation",
    push: "hidden online-sync command; stays available as hidden CLI push, but is not reachable over MCP",
    mcp: "stdio transport entry — spawned per project by an MCP client; not a task operation",
    openapi: "prints the bundled OpenAPI spec to stdout; no task state",
    setup:
      "installs a CLI-owned agent integration file (~/.pi/agent/extensions, or .pi/extensions with --project) on the developer's own machine; no MCP tool can install into a client's agent runtime, and the integration that does work over any client is the CLI pipe `vibeflow notifications --follow --exec`. Its flags (--project/--force/--check/--dry-run/--json) tune that one local install, so no schema field owns them",
    serve: "long-running prototype/API server; the board server itself is reachable via start_kanban, but the HTML-target viewer mode is not an MCP operation",
    telemetry: "local telemetry opt-in/opt-out config; not a task operation",
    status:
      "prints login state, connection info and task counts for a human; its --json form is for shell scripting, and no MCP tool needs a synchronous health probe — every tool reports its own errors",
  },
  flags: {
    // ── agents chat ────────────────────────────────────────────────────────
    // `steer_agent` maps to this command because the HUMAN spelling of
    // "correct the worker that is running" is typing into the chat `agents chat`
    // opened — the tool and the composer deliver the same frame. The flags below
    // belong to the ATTACH (which board, whether to attach at all, whether the
    // session is view-only), not to the line that gets delivered, so no steer
    // input field spells them.
    "agents chat --stream":
      "re-enables the attach after an opt-out — an attach decision, not a steer input; `steer_agent` requires an already-attached session",
    "agents chat --no-stream":
      "persists the attach opt-out in .vibeflow/config.json — the same file the steer reads, but the flag switches the SOCKET, not the delivery",
    "agents chat --input":
      "the CLI spelling of the SAME project setting a steer is gated by (`stream.input`, off by default). It is a per-project attach decision of the agent's own machine, so it is not a per-call steer field — a steer REFUSES with STEER_INPUT_DISABLED while it is not \"on\"",
    "agents chat --force":
      "overrides the one-attach-per-project lock — a deliberate local override with no MCP counterpart to expose",
    "agents chat --local":
      "which board this terminal attaches to; a tool call is already addressed by its own server, so there is nothing to choose per call",
    "agents chat --online":
      "the hosted half of the same attach choice (`--local` above); the steer tool is local-only until the hosted twin lands",
    "agents chat --json":
      "rendering switch only — the MCP tool answer is already JSON, so no input field corresponds to it",
    // `delegate_task` carries the handoff brief as a tool INPUT, so the CLI's
    // `--to`/`--brief` are the same values spelled for a human: classified here
    // only because the tool's schema already declares both.
    "agents delegate --to":
      "the tool's `agent` field — same value, CLI spelling (a required option)",
    "agents delegate --brief":
      "the tool's `brief` field — same value, CLI spelling",
    // `--override` is the CLI spelling of the tool's `override` input; the tool
    // schema owns the value, so it is classified rather than re-declared.
    "tasks --override":
      "the claim tool's `override` field — CLI spelling on `tasks --next`",
    // The create-time SHAPE gate for a decomposed child (workflow §12.1 stage 4,
    // ticket ovji0sfj2). It is a local guarantee, not a value an MCP client
    // passes: `create_task` has no assignee field on the online create contract,
    // so a `decompose` input there could only be honoured by a route that does
    // not exist yet. Exposing the flag as a field would let a caller believe it
    // was enforced and get an unassigned child — the exact invisible work this
    // gate exists to stop. Hosted parity is PROVISIONAL on the ticket.
    "tasks --decompose":
      "creates the child a stage-4 decomposition promises (an epic, an owner, `todo`, and the four required sections) or refuses by name — a LOCAL create-time guarantee. `create_task` has no assignee field to pair it with, so an MCP `decompose` input would promise an enforcement the hosted route cannot keep",
    // The opt-in STRICT form of the result-block check (§12.1 stage 7, ticket
    // veauupz25). The check itself is CLI-only today: `update_task` does not
    // parse the block, so a `requireResultBlock` input field would promise a
    // gate MCP does not run — the exact lie the flag exists to stop. When the
    // hosted comment writer gets the reader, this is the field it becomes.
    "tasks --require-result-block":
      "turns the result-block WARNING on the review transition into a refusal for the caller that wants the gate (CI, a hook, an agent harness). CLI-only while `update_task` does not parse the block: a schema field would promise an enforcement MCP cannot keep",
    "agents delegate --json":
      "rendering switch only — the MCP tool answer is already JSON",
    // `--json` is a RENDERING switch for a human or a shell script; the MCP
    // tool's answer is already the machine form, so there is nothing for an
    // input field to carry. Same rule the other read commands' --json follows.
    // ── agents brief (P5-1) ───────────────────────────────────────────────
    // The brief is an ARTIFACT of one board's local registry file, edited by a
    // human (see the command entry above). None of its flags is board state an
    // MCP client acts on.
    "agents brief --set":
      "authors the board's standing instructions in the local registry file — a provisioning act of the board's owner, not board state a remote call acts on",
    "agents brief --file":
      "the same authored write, read from a file instead of the command line (long markdown is awkward to quote); no MCP counterpart for the same reason",
    "agents brief --clear":
      "removes the board's brief so new sessions inject nothing; a removal of authored configuration, human-only like the write it undoes",
    "agents brief --json":
      "rendering switch only — the brief is local configuration, so there is no MCP operation for machine output to mirror",
    // ── agents model ──────────────────────────────────────────────────────
    // The model is an optional per-agent override on the row (see the
    // `agents model` command entry above): a registry field write, not a task
    // operation, so none of its flags is an MCP input field.
    "agents model --clear":
      "removes the per-agent model override so the harness falls back to its own default; a registry field write, human/orchestrator-owned like `agents add`",
    "agents model --json":
      "rendering switch only — the model write is local registry configuration, not an MCP operation for machine output to mirror",
    "agents add --model":
      "sets the optional per-agent model override at create time (`settings.model` on the new row); part of the human-owned registry create act, not an MCP input",
    "agents list --json":
      "rendering switch only — the MCP tool answer is already JSON, so no input field corresponds to it",
    // `--board` is a PROJECT POINTER, not a per-call scope (P4-2). A tool call
    // has no working directory to be pointed at: `list_agents` reads the
    // project's own board (ADR-0005) and the server applies its own scope, so
    // there is nothing for an input field to spell — and exposing a board
    // selector over MCP would reintroduce exactly the machine-global selection
    // the pointer rule removes.
    "agents list --board":
      "a PROJECT POINTER: a board id CONFIRMS the link this directory already has (a mismatch is refused, never adopted) and a directory re-roots the command onto that project. It has no MCP counterpart because a remote call has no cwd to point from — and because a board selector a client could set per call is the cross-board act ADR-0005 forbids.",
    // `demo` is a human first-run affordance: it seeds a disposable example
    // store and opens a browser (see the `demo` command entry above). Its
    // flags tune that one boot — port/host/browser opening and a reseed — and
    // none of them is a task operation an MCP client would spell.
    "demo --port": "ports the demo board server; start_kanban owns port selection over MCP",
    "demo --host": "binds the demo board server; start_kanban owns binding over MCP",
    "demo --no-open": "suppresses the browser launch of a human-facing demo boot; MCP clients never open browsers",
    "demo --reset": "reseeds the disposable demo store; there is no MCP equivalent because no tool seeds example data",
    // Machine-output formatting for human CLI rendering. The MCP wire payload
    // is already JSON on every tool, so there is no operation to map it to.
    // Previously owned by export_prompt's cliRef (ticket 53b622fc removed it).
    "tasks --json":
      "output-format flag for `tasks` human rendering; every MCP tool already answers in JSON, so no tool owns it",
    "tasks --commit":
      "commits staged paths and links the SHA to a task — a local git workflow; update_task covers the review auto-commit path",
    "tasks --task": "task selector for --commit only; not an operation on its own",
    "tasks --message":
      "commit message for --commit only; update_task uses commitMessage at review",
    "tasks --dry-run":
      "CLI preview flag; every mutating tool exposes a `dryRun` input instead",
    // Machine-output switch for the pull report. The MCP wire payload is
    // already JSON on every tool, so no pull input field spells it — same
    // reason as the tasks --json entry above.
    "pull --json":
      "output-format flag for `pull` human rendering; the pull tool already answers in JSON, so no tool owns it",
    "tasks --reindex-sort-keys":
      "one-time board-ordering maintenance; idempotent re-key, no MCP equivalent",
    "tasks --normalize":
      "one-time store healing (drop schema-invalid type values and empty links arrays); idempotent local maintenance, no MCP equivalent",
    "tasks --apply":
      "write switch for the --normalize dry-run; a maintenance-mode flag, not an operation — same reason as tasks --normalize",
    "tasks --all":
      "unbounded listing is CLI-only: list_tasks deliberately has no unbounded mode — it pages with nextCursor and caps limit at the documented default, and its description sends clients to CLI --all for everything, so no input field spells it",
    // Mode selectors. Over MCP the tool IS the mode: the operation name
    // replaces the flag, and the target arrives as the tool's own `id`
    // input, so no schema field can spell the flag that chooses the mode.
    "tasks --edit":
      "mode selector for the edit operations — over MCP the tool IS the mode (update_task, add_comment, attach_file) and the target is their `id` input, so there is no input field for the flag that picks them",
    "tasks --add":
      "mode selector for create_task — the tool name is `tasks --add`, and a not-yet-existing task has no field the selector could map to",
    "tasks --get":
      "mode selector for get_task; the target arrives as the tool's `id` input, so the CLI flag that picks the mode has no schema field",
    "tasks --aggregate":
      "a READ RENDERING of a parent's children (workflow §12.1 stage 8), not a capability an MCP client lacks: get_task already returns the child rows and their comments, so an orchestrator over MCP composes the same answer from those rows, and the report prints through the SHARED result-block parser rather than a second one. The flag selects the render mode, so no input field can spell it — same reason as tasks --get",
    "tasks --next":
      "mode selector for claim_next_task — the tool claims the next task itself, so there is nothing for an input field to select",
    // CLI spellings of fields the schema spells differently. Each mirrors an
    // mcpOnlyFields entry: same capability, different name/shape.
    "tasks --set-status":
      "CLI spelling of the status transition; update_task carries it in its `status` input field (attach_file's cliRef names --set-status only because the real CLI form is `tasks --edit <id> --set-status review --report-file`), and no input field is spelled setStatus",
    "tasks --set-parent":
      "update_task.parent is the one string field covering this surgical spelling — set with --set-parent, clear with --no-parent; see mcpOnlyFields.update_task.parent",
    "tasks --no-parent":
      "clearing spelling of update_task.parent (empty string clears, same as --no-parent); no input field is spelled noParent — see mcpOnlyFields.update_task.parent",
    "tasks --lease-token":
      "renews the claim lease a running agent already holds, carrying a per-machine fencing token that came out of that agent's own claim — there is no held lease for an MCP client to renew, and update_task's claim path mints/renews it server-side",
    "tasks --relates":
      "surgical link add; update_task declares the capability as its `links`/`addLinks` arrays (MERGE), so the schema carries it under a different field — see mcpOnlyFields.update_task.addLinks",
    "tasks --blocks":
      "surgical link add of type blocks; update_task declares the capability as `links`/`addLinks` (MERGE) — same reason and same field as tasks --relates, see mcpOnlyFields.update_task.addLinks",
    "tasks --unrelates":
      "surgical link removal; update_task declares the capability as `removeLinks` (named taskId+type pairs), so no input field is spelled unrelates — see mcpOnlyFields.update_task.removeLinks",
    "tasks --unblocks":
      "surgical link removal of type blocks; update_task declares the capability as `removeLinks` — same field as tasks --unrelates, see mcpOnlyFields.update_task.removeLinks",
    "tasks --attach":
      "the CLI reads the bytes from a path on disk; attach_file takes filename+contentB64 instead because an MCP client may not share this filesystem, so no input field is spelled attach — see mcpOnlyFields.attach_file.filename",
    "tasks --get-file":
      "the CLI takes the task id and filename as one `--get-file <id> <name>` pair and writes the bytes to disk; get_file takes id+filename/fileId and returns contentB64 instead because an MCP client may not share this filesystem, so no input field is spelled get-file — see mcpOnlyFields.get_file.filename",
    "tasks --out":
      "destination path for the downloaded bytes on disk; get_file returns the bytes as contentB64 instead because an MCP client may not share this filesystem, so no input field is spelled out",
    // Destructive local operations: MCP has no delete tool by design, so
    // these flags have no tool to own them. Classified rather than mapped.
    "tasks --delete":
      "deletes a task (recursively online). No MCP tool deletes anything: a destructive operation that an agent can trigger in a loop is a footgun, so deletion stays a human CLI action",
    "tasks --yes":
      "confirmation bypass for the destructive --delete preview; meaningless without a delete tool, and intended to stay a deliberate human confirmation",
    "tasks --move":
      "modifier of --attach that deletes the LOCAL source file after a successful upload; attach_file never deletes a client file, and an MCP client may not share the filesystem",
    "tasks --report-file":
      "the CLI reads the report bytes from a path on disk; attach_file takes `filename`+`contentB64` instead because an MCP client may not share this filesystem, so no input field is spelled reportFile — see mcpOnlyFields.attach_file.filename",
    "verify --json":
      "verify_task always answers JSON on the wire; --json is the CLI renderer switch for the human-readable terminal output",
    "verify --timeout":
      "verify_task.timeoutMs carries the same bound (same default, same range) — the field is camelCase with the unit, so its dashed form --timeout-ms is not the flag anyone types; see mcpOnlyFields.verify_task.timeoutMs",
    "status --json":
      "get_project already answers JSON on the wire; --json is the CLI renderer switch for the human-readable status text that the hidden status alias (get_project's cliRef) prints",
    "kanban --no-open":
      "start_kanban returns the board URL instead of launching a local browser; whether a terminal opens one is a local concern, not a server capability — see the kanban entry in commands",
    "kanban --no-changelog":
      "suppresses the changelog panel printed in the terminal; the MCP result carries the server URLs and guide, not terminal chrome — see the kanban entry in commands",
    "kanban --dev":
      "runs the board dev server with rebuild-on-change — a local development concern, not a server capability an MCP client configures",
    "kanban --project":
      "pins a project root from the command line; an MCP server is spawned per project, so the project is the server's own context, not a per-call tool input",
    "verify --filter":
      "style_diff filter used only by `vibeflow verify style_diff`; verify_task exposes only id/url/timeoutMs/dryRun",
    "verify --pixels":
      "pixel evidence (baseline/after selector-region PNGs + PIXEL_DELTA line) captured only by `vibeflow verify --pixels`; verify_task exposes only id/url/timeoutMs/dryRun",
    "verify --min-pixel-delta":
      "threshold demanding a visible pixel change, only meaningful with --pixels; verify_task exposes only id/url/timeoutMs/dryRun",
    // Pre-hook bypass (Stage 2, ADR-0006): a LOCAL invocation modifier —
    // it skips the pre-gate loudly (HOOK_BYPASSED notice + local audit
    // record), never changes what the operation writes. The operation layer
    // carries it as ctx.hookBypass (set by the local stdio MCP host when it
    // participates), so no tool input field spells the flag itself.
    "tasks --no-verify":
      "local pre-hook bypass for the gated tasks invocations (add/edit/delete/next/comment); skips the gate loudly, never silently — see the Stage 2 entry above",
    "pull --no-verify":
      "local pre-hook bypass for the gated pull; skips the gate loudly, never silently — see the Stage 2 entry above",
    "verify --no-verify":
      "local pre-hook bypass for the gated verify run; skips the gate loudly, never silently — see the Stage 2 entry above",
    // `notifications` renderers. The feed itself is get_notifications; these
    // spell HOW a terminal reads it, not WHAT is read.
    "notifications --json":
      "output-format flag for the human-readable notification lines; get_notifications already answers JSON on the wire, so no input field owns it",
    "notifications --local":
      "backend selector spelled as a flag; get_notifications carries the same choice as its `target` field (\"local\"), so no input field is named --local — see mcpOnlyFields.get_notifications.target",
    "notifications --online":
      "backend selector spelled as a flag; get_notifications carries the same choice as its `target` field (\"online\"), so no input field is named --online — see mcpOnlyFields.get_notifications.target",
    "notifications --follow":
      "CLI-only polling loop: it re-reads every 2 s and never returns, which is a terminal workflow an MCP client performs by calling get_notifications again with `nextTs` — a long-lived stdio tool call would block the session",
    "notifications --exec":
      "CLI-only child-process pipe: `--exec <cmd>` starts one long-running child and writes each new event to its stdin, a shell composition no MCP client can express (it has no child process to pipe into)",
    // `--filter-*` subscription flags (ticket za93ov003x6rbqv2xy9detoo): they
    // narrow what THIS follower's terminal and --exec child receive. The MCP
    // feed deliberately stays unfiltered — a remote consumer applies its own
    // rule to the whole window — so no tool input field spells a filter.
    "notifications --filter-taskId":
      "follower-side subscription dimension: narrows what THIS CLI's terminal (and its --exec child) receive; get_notifications deliberately answers the whole window so a remote consumer applies its own rule, so no MCP input field spells a filter",
    "notifications --filter-type":
      "follower-side subscription dimension (event type, repeats OR) for the local follower's own reading; the MCP feed stays unfiltered on purpose — same reason as --filter-taskId",
    "notifications --filter-mention":
      "follower-side subscription dimension (who a comment NAMED with `@handle`, repeats OR) so a watching agent can subscribe to its own mentions; the MCP feed stays unfiltered on purpose — same reason as --filter-taskId",
    "notifications --filter-actor":
      "follower-side subscription dimension (event actor, repeats OR) keyed to the agent reading its own terminal; the MCP feed stays unfiltered — same reason as --filter-taskId",
    "notifications --filter-status":
      "follower-side subscription dimension (announced status, repeats OR) for the local follower's own reading; the MCP feed stays unfiltered — same reason as --filter-taskId",
    "notifications --filter-taskType":
      "follower-side subscription dimension (the task's type, repeats OR) resolved from the project's own task store; the MCP feed stays unfiltered — same reason as --filter-taskId",
    "notifications --no-filter":
      "bypasses EVERY filter layer for one local CLI run — both files (project .vibeflow/notifications-filter.json and the user-level ~/.vibeflow one) AND the board's own setting for this agent (agents.settings.notify.filter, read at the same identity the feed read sends) — workflow configuration of the agent's own session, nothing for a remote MCP call to bypass",
    "notifications --filter-reset":
      "alias of --no-filter: bypasses every filter layer (both files and the board's setting for this agent) for one run — the same session-local workflow switch, same reason",
  },
};

// ── MCP Surface Classification (G5) ───────────────────────────────────────

/**
 * The REVERSE of `intentionallyNotExposed`: MCP tool input fields with NO CLI
 * flag analogue, keyed `"tool.field"`.
 *
 * G1 above walks the CLI and fails on an unclassified flag — but it only ever
 * looks in one direction. It never asks the opposite question: does every MCP
 * input field correspond to something a CLI user can actually type?
 *
 * That blind spot was not theoretical. `update_task` advertised
 * `cliRef.flags: ["--set-parent", "--no-parent"]` while its real input was a
 * `links` array with destructive whole-set replace semantics, and those two
 * CLI flags were surgical. G1 passed it: both flag names existed. The gate
 * validated spelling and was blind to meaning, which is exactly the class of
 * divergence an MCP client cannot discover by reading the docs.
 *
 * That one divergence is now closed — `links` merges like --relates/--blocks,
 * and `clearLinks` is the only destructive field — but the gate stays,
 * because the class of bug is not gone.
 *
 * So this list is the auditable record of every place the two surfaces are
 * genuinely not 1-1. Keep it SHORT and honest: an entry here is a claim that
 * the asymmetry is deliberate and understood, and G5 fails on a stale entry
 * exactly as G1 fails on a stale flag exemption. A field that appears here
 * without a real reason is worse than a field that is missing, because it
 * looks reviewed.
 *
 * Structural cases are handled by the G5 test itself rather than listed here
 * (a tool's `id` field matching its command's positional task-id argument, and
 * `dryRun`, which every mutating tool exposes on purpose). Only real
 * capability differences belong in this list.
 */
export const mcpOnlyFields: Record<string, string> = {
  // `agents delegate` spells these as POSITIONAL + required options, and the
  // guard's flag scan reads `.option("--x")`; the values are identical, so this
  // is a spelling difference, not a capability that exists only over MCP.
  "delegate_task.taskId":
    "the CLI's positional `<taskId>` argument — same value, different spelling",
  "delegate_task.agent":
    "the CLI's required `--to <agent>` option (declared in intentionallyNotExposed.flags because the tool schema already owns it)",
  "delegate_task.dryRun":
    "the CLI delegation has no --dry-run yet: the input exists because every mutating tool must declare one, and adding the flag is a separate (small) CLI change",
  "delegate_task.brief":
    "the CLI's `--brief <text>` option — same value, different spelling",
  // ── steer_agent ─────────────────────────────────────────────────────────
  // A steer is an agent-to-agent act over the live stream: the CLI spelling of
  // "type into a running session" is a HUMAN typing in the chat panel that
  // `agents chat` opened. There is no argv form for it, and inventing one would
  // add a second way to reach the same relay without a second audience.
  "steer_agent.agent":
    "no CLI flag: a steer targets a live session by NAME, and the CLI's relation to that session is `agents chat` (the human typing into it) — the delivered line IS the human input path",
  "steer_agent.text":
    "no CLI flag: the text of the correction, and the only CLI spelling of a line delivered into a running session is the chat composer itself",
  "steer_agent.taskId":
    "no CLI flag: naming the ticket a scope-changing steer is about (`update_task` / `tasks --edit` is how the ticket itself is written, in the same act)",
  // ── Link mutation ───────────────────────────────────────────────────────
  // This is the divergence that started all of it, and it is now closed on
  // BOTH sides. No MCP field deletes a link any more: `links` and `addLinks`
  // merge, `removeLinks` drops named pairs, and the only whole-set removal is
  // `clearLinks: true` — which is precisely why it is a separately named
  // boolean and not an empty array, since an empty array is what a client
  // sends by accident.
  //
  // What still differs is field SHAPE, not capability: MCP takes arrays where
  // the CLI takes repeatable flags (--relates/--blocks, --unrelates/--unblocks,
  // --set-parent). That is the same difference as create_task.tags vs --tag.
  "update_task.links":
    "merge. Links you do not name are preserved, so this is the same semantic as --relates/--blocks; MCP-only in field SHAPE (one array vs two repeatable flags), exactly like create_task.tags vs `tasks --tag`.",
  "update_task.addLinks":
    "additive merge. The CLI equivalent is --relates/--blocks, both applied through buildAddLinks, so this is MCP-only only in field NAME (one array vs two repeatable flags), not in capability.",
  "update_task.removeLinks":
    "removes exactly the named taskId+type pairs. The CLI equivalent is --unrelates/--unblocks, both applied through buildRemoveLinks, so this is MCP-only in field NAME, not in capability.",
  // The one place the two surfaces deliberately do NOT agree: every CLI link
  // flag preserves what it does not name, so there is no flag that can drop the
  // whole set. Making the MCP destructive path a named boolean keeps a client
  // from reaching data loss by sending an empty array.
  "update_task.clearLinks":
    "the ONLY way to remove links wholesale, and MCP-only by design. No CLI flag clears the whole set — every --set-parent/--relates/--blocks/--unrelates/--unblocks preserves the links it does not name — so the destructive path is an explicitly named boolean rather than an empty array a client could send by accident. To drop one link, name it in removeLinks instead.",
  "update_task.parent":
    "set/replace the parent link through buildSetParentLinks, the same helper as --set-parent (empty string clears, same as --no-parent). MCP-only in field SHAPE: one string-or-empty field vs two CLI flags. Applied after clearLinks/links/addLinks/removeLinks so it wins when combined.",

  // ── Annotated-task fields ──────────────────────────────────────────────
  // An annotated task (url + selector) is the whole point of the overlay. The
  // CLI's `--add` could NOT express it at all, so an annotated task was only
  // creatable over MCP — the terminal could not do the product's central thing.
  // `--url`, `--selector` and `--sort-key` were added to `--add` to close that;
  // these entries remain because the MCP FIELDS still have no exact CLI flag
  // counterpart, and the record has to say why rather than silently disappear.
  "create_task.url":
    "URL the annotation targets. `tasks --add --url` now covers this, so the gap is CLOSED; kept because the field name and the flag name differ only by the `--` prefix and G5 needs the mapping stated rather than inferred. Symmetric with create_task.selector.",
  "create_task.selector":
    "CSS selector of the annotated element. `tasks --add --selector` now covers this, so the gap is CLOSED. Paired with create_task.url to record an annotated task.",
  "create_task.cssSelector":
    "alias of create_task.selector kept for clients that prefer the explicit name; both write the same field. The CLI exposes the plain `--selector` name only.",
  "create_task.sortKey":
    "explicit board ordering key. `tasks --add` auto-assigns one; `--sort-key` now allows an override, so the gap is CLOSED.",

  "create_task.links":
    "merge. Links are ADDED to the new task, and `parent` (when given) is folded into the same union — a pair named twice is a no-op — so this is the same semantic as update_task.links and the CLI's --relates/--blocks. MCP-only in field SHAPE (one array vs repeatable flags; the CLI's `tasks --add` takes only the single `--parent`), exactly like create_task.tags vs `tasks --tag`.",

  // ── create_task.tags: array-vs-repeatable-flag difference ────────────────
  // The CLI does have --tag, but it is repeatable-for-AND. MCP takes the whole
  // array in one field, so the CLI flag is listed in create_task.cliRef and the
  // field itself is the array form of it. Recorded so the difference is
  // deliberate rather than an oversight.
  "create_task.tags":
    "array form of `tasks --tag` (repeatable, AND-matching). The flag is in cliRef; the field is its single-call array equivalent.",

  // ── Wire-level shape differences, not capability gaps ───────────────────
  "add_comment.author":
    "optional author override. The CLI always derives the author from git config, so a client that wants a specific author can only do so over MCP.",
  "attach_file.filename":
    "target filename. The CLI takes a path on disk via --report-file and reads the file itself; MCP takes the bytes and the name, because a client may not share a filesystem.",
  "attach_file.contentB64":
    "base64 file content — the same reason as attach_file.filename: an MCP client is frequently not on this machine, so the CLI's read-the-path-from-disk model does not apply.",
  "get_file.filename":
    "target filename to download. The CLI takes it as the second half of `--get-file <id> <name>` and writes the bytes to disk; get_file returns the bytes as contentB64, because a client may not share a filesystem.",
  "get_file.fileId":
    "online file id from the board's file list (remote mode only — the local store addresses files by name, and the CLI names them by name too). No CLI flag spells it because the CLI never addresses a download by file id.",
  "get_notifications.target":
    "which feed to read. The CLI spells the same choice as two mutually exclusive flags (`--local` / `--online`, both classified in intentionallyNotExposed.flags), so the field is MCP-only in NAME and SHAPE (one enum vs two switches), not in capability. Omit it on either surface and the project's own connection decides.",
  "verify_task.timeoutMs":
    "per-call verification timeout, and the CLI equivalent DOES exist: `vibeflow verify <task-id> --timeout <ms>` bounds one run with the same unit (milliseconds), the same 1000-300000 range and the same 60000 default, through the same AbortSignal the engine already honours. The field is MCP-only in NAME and SHAPE (a camelCase input field with a default vs a `--timeout` flag that also defaults), not in capability. Kept because the dashed form G5 looks for is `--timeout-ms`, which is not a flag anyone types.",

  // ── Per-call board scope (ticket cjdk7c1otcw1ugrhgnqwjttt) ─────────
  // `boardId` on the task-scoped tools is the ONE per-call scope override:
  // present → every request of that call carries `X-Vibeflow-Scope:
  // <boardId>`; absent → byte-for-byte the project-pointer behaviour. The
  // CLI has NO per-call --board on the task commands (it addresses the
  // project's own board, ADR-0005 — --board exists only on pull/push), so
  // no input field can spell a flag here: the capability is the server's
  // own per-request scope header, surfaced as a field only over MCP, where
  // a client may hold a boardId it learned from list_boards.
  "list_tasks.boardId":
    "per-call board scope: the CLI's task commands have no --board flag (they read the project's own board pointer, ADR-0005), so no input field can spell a flag — MCP-only in NAME, the same X-Vibeflow-Scope capability the server already applies per request.",
  "get_task.boardId":
    "per-call board scope: same reason as list_tasks.boardId — the CLI addresses the project's own board, so there is no --board flag for this field to map to.",
  "update_task.boardId":
    "per-call board scope: same reason as list_tasks.boardId — the CLI addresses the project's own board, so there is no --board flag for this field to map to; writes stay server-validated (a foreign boardId is refused with its membership error).",
  "add_comment.boardId":
    "per-call board scope: same reason as list_tasks.boardId — the CLI addresses the project's own board, so there is no --board flag for this field to map to.",
  "claim_next_task.boardId":
    "per-call board scope: same reason as list_tasks.boardId — the CLI addresses the project's own board, so there is no --board flag for this field to map to.",
  "attach_file.boardId":
    "per-call board scope: same reason as list_tasks.boardId — the CLI addresses the project's own board, so there is no --board flag for this field to map to; the upload POSTs to that board and the server asserts membership.",
};

// ── Tool Definitions ───────────────────────────────────────────────────────

export const manifest: ToolManifest[] = [
  {
    // Board discovery FIRST: a client learns boardIds here before it can
    // scope any board-addressed call, and the endpoint is the one v0 read
    // that needs no board scope (account-scoped by design).
    name: "list_boards",
    title: "List boards",
    // Description mirrors MCP_TOOL_DECLARATIONS list_boards in
    // @vibeflow-tools/api-core — same vocabulary, same spelling; update both
    // together (same rule as list_tasks above).
    description:
      "List every board this credential can see — id, name, slug and YOUR role on it — from the account-scoped board listing. Membership-scoped: only boards you are a member of come back, each carrying your role (owner/admin/member), and NO board scope is required, so this answers on a multi-board account where every board-scoped read answers 422 SCOPE_REQUIRED. Read-only; changes nothing. Call it FIRST when you need a `boardId` for another tool: discover the ids here, then pass the one you mean. An empty account is a success with an empty list, never an error.",
    cliRef: { command: "status", flags: [] },
    category: "admin",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: ListBoardsInput.shape,
    schema: ListBoardsInput.strict(),
    run: (ctx, input) =>
      listBoards(ctx, input as z.infer<typeof ListBoardsInput>),
  },
  {
    name: "delegate_task",
    title: "Delegate a task",
    description:
      "Hand a ticket to a named agent: sets the ticket's assignee and, when a brief is given, writes it into the ticket's `## Brief` section (replaced in place, so re-delegating updates the scope instead of stacking contradicting paragraphs). Returns the task id — the only durable handle either side needs. It does NOT move status: claiming is the assignee's act, and `claim_next_task` honours the assignment, so a delegation cannot make work look started that nobody has started. It cannot create an agent: an unregistered name is refused with AGENT_NOT_FOUND, because an assignment to nobody is invisible work. Target not live? Nothing is queued — the ticket waits in the pool, assigned and `todo`, and that IS the handoff.",
    cliRef: { command: "agents delegate", flags: [] },
    category: "task-write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: DelegateTaskInput.shape,
    schema: DelegateTaskInput.strict(),
    run: (ctx, input) =>
      delegateTask(ctx, input as z.infer<typeof DelegateTaskInput>),
  },
  {
    name: "steer_agent",
    title: "Steer a live worker",
    description:
      "Inject a correction into the turn a worker is running RIGHT NOW (ADR-0008 item 7: downward only, live only). NOT a message: nothing is stored and nothing is queued — there is no inbox to read later — so a target with no live socket is answered with the two BOARD ACTS that replace a message (`delegate_task` to assign the work, or `update_task` / `vibeflow tasks --edit` to edit the ticket or its `## Brief`), and that answer is a success, not an error. Downward ONLY, resolved from the caller's OWN registry row via `$VIBEFLOW_ACTOR` — or, when that is unset, the LIVE attach in this project (the board-facing name the claim uses, never the echo identity `pi-<pid>`); the result's `identity` field says which source answered (`env` / `attach`). Worker → orchestrator and worker → peer are both refused with STEER_NOT_DOWNWARD rather than dropped silently. Gated by the same permission the human path needs — `stream.input` in .vibeflow/config.json, OFF by default — so a steer is refused with STEER_INPUT_DISABLED instead of becoming the hole that bypasses it. ONE STEER PER TURN: a second correction in the same turn is refused with STEER_ALREADY_THIS_TURN (wait for the worker to settle) rather than piling up. Scope rule: pass `taskId` only when the steer CHANGES THE WORK; then the ticket must already be assigned to that worker (else STEER_TASK_NOT_STATED) and YOU edit it in the same act — this tool never writes the ticket, and a pure correction touches no ticket at all. Use it while a worker is running; use `delegate_task` when the work is not yet on the board.",
    cliRef: { command: "agents chat", flags: [] },
    category: "task-write",
    annotations: {
      // Nothing durable changes — no ticket, no file, no feed — but a running
      // session does, so it is not a read either.
      readOnlyHint: false,
      destructiveHint: false,
      // One per turn is the rule, so a repeat call is refused by name rather
      // than converging silently.
      idempotentHint: false,
      // It relays over the local board's HTTP surface.
      openWorldHint: true,
    },
    input: SteerAgentInput.shape,
    schema: SteerAgentInput.strict(),
    run: (ctx, input) => steerAgent(ctx, input as z.infer<typeof SteerAgentInput>),
  },
  {
    name: "list_agents",
    title: "List agents",
    description:
      "List the agents registered on this board: name, role, harness, whether notifications wake them, the live/offline presence right now, and which one owns the FRONT DOOR. Read-only; changes nothing. Answers on BOTH surfaces from the project's own board: `.vibeflow/agents.json` locally, `GET /api/v0/agents` when the project is linked to a hosted board (whose rows, computed `live` and `frontDoor` are the same shape). An OFFLINE agent is still listed, as `live: false` — presence is computed at read time, never stored and never a filter. Use it to VALIDATE a target before `delegate_task` — delegation resolves an agent BY NAME, and a name you invented assigns the ticket to nobody. It deliberately does NOT answer \"what is each agent doing\": there is no stored status or last-seen (a stored last-seen outlives the process that wrote it), so an agent's work is read from its tickets and leases with `list_tasks(assignee)`. `live` means a socket is open this second, not that a registration exists.",
    cliRef: { command: "agents list", flags: [] },
    category: "task-read",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      // It can reach the board: on a linked project the roster is an HTTP read.
      openWorldHint: true,
    },
    input: ListAgentsInput.shape,
    schema: ListAgentsInput.strict(),
    run: (ctx, input) =>
      listAgentsOp(ctx, input as z.infer<typeof ListAgentsInput>),
  },
  {
    name: "list_tasks",
    title: "List tasks",
    // Description mirrors MCP_TOOL_DECLARATIONS list_tasks in
    // @vibeflow-tools/api-core (ticket b2e56212) — same vocabulary, same
    // spelling; update both together.
    description:
      "List tasks with optional filters — the same listing as `vibeflow tasks` (same filters, same scope, same order). Unfiltered: ROOT tasks only (a child belongs to its parent's card — set children:true to include them). Filtered (status/type/user/assignee/mine/tag/search): an explicit search returning EVERY match, children included. `user` filters the AUTHOR (who created the ticket) and `assignee` filters the ASSIGNEE (the `agent` a ticket is delegated to, matched like the agent registry's name key — trimmed, whitespace-collapsed, case-insensitive); `mine` is shorthand for assignee = your board identity (the same identity claim_next_task uses: $VIBEFLOW_ACTOR when set, otherwise the LIVE attach running in this project, whose lock names the agent) and REFUSES with MINE_REQUIRES_ACTOR when neither resolves, rather than answering with the whole board. `search` is a fuzzy relevance search over title, description, comments and tags (same shared matcher as `vibeflow tasks --search` and the v0 `q` param: every whitespace-separated token must match as an ordered subsequence of one field, case-insensitive and typo-tolerant, AND across tokens; spans every status with matching children always included; ranked by score asc then id asc, named in the `order` echo). Counts are labelled by scope: totalMatching (every match), totalRoots (matching roots), hiddenChildren (matches omitted by root-only scope), returned (rows in `tasks`), limit (echoed RESOLVED — 0 is not supported and falls back to the default of 20, named in `limitNotice`; there is no unbounded mode, page with nextCursor or CLI --all for everything), truncated + hint (present only when the limit cut rows). Position: offset (0-based index of the first returned row), remaining (rows in THIS query's scope NOT in this response — totalRoots-based when root-only, totalMatching-based otherwise, so offset + returned + remaining always equals the scope size; 0 means exhausted), nextCursor (opaque continuation, null exactly when exhausted), order (the effective sort applied, so a continuation is stable). Projected rows (fields) always carry commentCount/fileCount even when the arrays are omitted. Use it to browse or search the board; use get_task when you already hold an id, and claim_next_task when you want the next unit of work claimed rather than just listed.",
    cliRef: {
      command: "tasks",
      flags: [
        "--status",
        "--type",
        "--user",
        "--assignee",
        "--mine",
        "--tag",
        "--search",
        "--limit",
        "--all",
        "--fields",
        "--children",
      ],
    },
    category: "task-read",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: ListTasksInput.shape,
    schema: ListTasksInput.strict(),
    run: (ctx, input) =>
      listTasks(ctx, input as z.infer<typeof ListTasksInput>),
  },
  {
    name: "get_task",
    title: "Get task",
    description:
      "Get a single task by ID with full details including comments and files. Pass `fields` (e.g. [\"id\",\"title\",\"status\"]) for a compact projection instead of the full record. Read-only; changes nothing. Use it when list_tasks gave you an id or you already hold one; use list_tasks to search the board, and claim_next_task to pull the next unit of work.",
    cliRef: {
      command: "tasks",
      flags: ["--get"],
    },
    category: "task-read",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: GetTaskInput.shape,
    schema: GetTaskInput.strict(),
    run: (ctx, input) => getTask(ctx, input as z.infer<typeof GetTaskInput>),
  },
  {
    name: "get_project",
    title: "Get project",
    description:
      "Return the resolved project this server is attached to: name, absolute root, git branch and mode. Read-only; takes no input and changes nothing. Call it when you need board location or branch context before operating on tasks.",
    cliRef: { command: "status", flags: [] },
    category: "admin",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: GetProjectInput.shape,
    schema: GetProjectInput.strict(),
    run: (ctx, input) => getProject(ctx, input as z.infer<typeof GetProjectInput>),
  },
  {
    name: "create_task",
    title: "Create task",
    description:
      "Create a new task with title, description, and metadata. Pass `fields` (e.g. [\"id\",\"title\",\"status\"]) for a compact answer instead of the full task object; pass dryRun to validate without writing anything. LINKS merge: `links` ADDS every listed taskId+type pair to the new task and `parent` (when given) is folded into the same union, so sending both merges once and a pair named twice is a no-op — the same MERGE semantic update_task has, where a link you do not name is simply absent (a new task has nothing to preserve). `links: []` is REFUSED — omit the field for no links. Use it for a new unit of work; use update_task to change an existing task, and add_comment to discuss one without editing it.",
    cliRef: {
      command: "tasks",
      flags: [
        "--add",
        "--title",
        "--description",
        "--type",
        "--priority",
        "--tag",
        "--parent",
        "--url",
        "--selector",
        "--sort-key",
        "--fields",
      ],
    },
    category: "task-write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: CreateTaskInput.shape,
    schema: CreateTaskInput.strict(),
    run: (ctx, input) =>
      createTask(ctx, input as z.infer<typeof CreateTaskInput>),
  },
  {
    name: "update_task",
    title: "Update task",
    description:
      "Update an existing task. Supports status changes, title/description updates, adding comments, flagging needs-attention, and changing the task's links (parent/relates/blocks). Pass setAttention:true (with `comment` carrying the reason — refused without one) to flag the task, or clearAttention:true to clear the flag. Pass `fields` (e.g. [\"id\",\"status\"]) for a compact answer instead of the full task object; pass dryRun to preview the edit without writing anything, and `branch` to record the work branch (required on the review transition when the project sets createBranch). REVIEW GATE (same rules as `vibeflow tasks --edit`, same codes): status \"review\" REQUIRES `comment` (refused REVIEW_COMMENT_REQUIRED); an ANNOTATED task (url + selector) additionally REQUIRES a verdict (`setVerify` pass/fail/cannot — refused VERIFY_REQUIRED); `commitMessage` is REQUIRED when auto-commit is ON (refused COMMIT_MESSAGE_REQUIRED); a Research task must NOT carry a verdict (refused RESEARCH_VERIFY_NOT_ALLOWED — submit Research with its .md report, no verdict). Pass setVerify to record your verification verdict: \"pass\" attests the task IS implemented correctly (verified=true, green badge — required for annotated tasks at the review transition, which `vibeflow verify` never sets itself), \"fail\" records that it is NOT implemented correctly (verified=false, amber badge, the review gate rejects it), and \"cannot\" clears the verdict back to absent (no badge) for a task that cannot be assessed here — \"cannot\" REQUIRES verifyReason, which is recorded in the task's activity. Use it to change a task you already hold; use add_comment to discuss without changing fields, and verify_task to actually RUN visual verification (a verdict here records an assessment, it runs nothing).\n\nLINKS — everything merges, and `clearLinks` is the only destructive path. `links` and `addLinks` both MERGE: a link you do not name is PRESERVED, and re-sending a link that is already there is a no-op, so neither of them can destroy a link by being incomplete. `removeLinks` removes exactly the taskId+type pairs you name and leaves every other link alone. `clearLinks: true` is the ONLY way to remove links wholesale — to drop a single link, name that taskId+type in `removeLinks` rather than editing `links`. Omitting all four fields leaves links untouched. The CLI's `--set-parent`/`--relates`/`--blocks`/`--unrelates`/`--unblocks` behave the same way (each is surgical and preserves every link it does not name), so the CLI and MCP surfaces now agree on link semantics.",
    cliRef: {
      command: "tasks",
      flags: [
        "--edit",
        "--set-status",
        "--title",
        "--description",
        "--branch",
        "--comment",
        "--commit-message",
        "--set-verify",
        "--verify-reason",
        "--set-attention",
        "--clear-attention",
        "--set-parent",
        "--no-parent",
        "--relates",
        "--blocks",
        "--unrelates",
        "--unblocks",
        "--fields",
      ],
    },
    category: "task-mutate",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: UpdateTaskInput.shape,
    schema: UpdateTaskInput.strict(),
    run: (ctx, input) =>
      updateTask(ctx, input as z.infer<typeof UpdateTaskInput>),
  },
  {
    name: "claim_next_task",
    title: "Claim next task",
    description:
      "Claim the highest-priority todo task and set it to in-progress: the returned object IS the claimed task. Roots first: a todo ROOT is claimed before any child — the root is the unit of work, so work through its children after claiming it. When no todo root is claimable, falls back to the highest-priority matching todo child of live work (parent chain todo/in-progress/review) and says so explicitly (a CHILD_CLAIM notice naming the parent); children of backlog/done parents are refused, never sliced off. Optional type/user/tag filters narrow the pool (tags every-match); pass dryRun to preview the claim without moving the task. An empty board — or a valid filter matching nothing — is a SUCCESS with a `null` result, the same as 'vibeflow tasks --next --json' reporting `task:null` with exit 0. Use it to pull the next unit of work; use list_tasks to browse without claiming, and get_task to inspect a task you already hold.",
    cliRef: {
      command: "tasks",
      flags: ["--next", "--type", "--tag"],
    },
    category: "task-mutate",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: ClaimNextTaskInput.shape,
    schema: ClaimNextTaskInput.strict(),
    run: (ctx, input) =>
      claimNextTask(ctx, input as z.infer<typeof ClaimNextTaskInput>),
  },
  {
    name: "add_comment",
    title: "Add comment",
    description: "Add a comment to a task without changing any of its fields. The body is `comment` — the same name as the CLI's --comment flag and update_task's field. `author` defaults to agent; pass dryRun to validate without writing. Use it to discuss or record progress; use update_task's `comment` when the note accompanies a status or field change (review REQUIRES the note on the same call).",
    cliRef: {
      command: "tasks",
      // The only form that writes a comment is `tasks --edit <id> --comment`;
      // the bare `tasks --comment` form is rejected with E_USAGE (index.ts),
      // so naming only --comment here would point at a no-op.
      flags: ["--edit", "--comment"],
    },
    category: "task-write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: AddCommentInput.shape,
    schema: AddCommentInput.strict(),
    run: (ctx, input) =>
      addComment(ctx, input as z.infer<typeof AddCommentInput>),
  },
  {
    name: "attach_file",
    title: "Attach file",
    // The .md/Research role is stated HERE because this description is what a
    // client reads: it is the only place a refused agent learns that
    // attach_file is the recovery path for RESEARCH_REPORT_REQUIRED.
    description:
      "Attach a file to a task (content as base64) without changing any of its fields. Re-attaching an existing filename overwrites its bytes in place — the file list gains no duplicate. Pass dryRun to validate without writing. A filename ending in `.md` is what satisfies the research-report gate: a `type:\"Research\"` task is refused review with RESEARCH_REPORT_REQUIRED until a `.md` is attached, so attaching the report is how to recover from that refusal. Use it for reports, screenshots and evidence; use add_comment for discussion text.",
    cliRef: {
      command: "tasks",
      // The CLI form is `tasks --edit <id> --set-status review --report-file <path>`.
      // Naming only --report-file made `id` look like an MCP-only field, which
      // is what G5 caught: the report upload is an EDIT of a named task that
      // moves to review, not a standalone flag.
      flags: ["--edit", "--set-status", "--report-file", "--attach"],
    },
    category: "task-write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: AttachFileInput.shape,
    schema: AttachFileInput.strict(),
    run: (ctx, input) =>
      attachFile(ctx, input as z.infer<typeof AttachFileInput>),
  },
  {
    name: "get_file",
    title: "Get file",
    description:
      "Download a file attached to a task, returned as base64 with its filename, content type and size. Give the task `id` plus the attached `filename` (either mode) or the online `fileId` (remote mode only). Read-only; changes nothing. Use it to read back an attachment the file list only names — the remote list carries no bytes, so this is how an agent actually sees the content.",
    cliRef: {
      command: "tasks",
      // The CLI form is `tasks --get-file <id> <name> [--out <path>]`:
      // the bytes land on disk, while get_file returns them as base64
      // because an MCP client may not share this filesystem — the same
      // reason attach_file takes contentB64 instead of a path.
      flags: ["--get", "--get-file", "--out"],
    },
    category: "task-read",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: GetFileInput.shape,
    schema: GetFileInput.strict(),
    run: (ctx, input) =>
      getFile(ctx, input as z.infer<typeof GetFileInput>),
  },
  {
    name: "get_notifications",
    title: "Get notifications",
    // CLI-only tool (api-core's CLI_ONLY_MCP_TOOLS): the feed is the caller's
    // own — `.vibeflow/notifications.jsonl` or the board that project is
    // linked to — so a hosted server has nothing to read.
    description:
      "List task notifications (create/update/claim/comment) newer than a timestamp. Returns a `nextTs` token to pass on the next call. `since` is INCLUSIVE, so the boundary event may repeat — dedupe on `id`. Events are deliberately minimal ({id, ts, type, taskId, actor, changed?, to?}) so you read the task itself with get_task instead of carrying a whole record. `target` picks the feed: `local` is the project's own log (always available), `online` is the board it is linked to. Read-only; changes nothing. Use it to poll or wait for work that landed while you were busy, not to read task content.",
    cliRef: {
      command: "notifications",
      // --follow/--exec are CLI-only streaming flags (classified in
      // intentionallyNotExposed.flags); `target` is the schema spelling of
      // --local/--online (mcpOnlyFields).
      flags: ["--since", "--limit"],
    },
    category: "task-read",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: GetNotificationsInput.shape,
    schema: GetNotificationsInput.strict(),
    run: (ctx, input) =>
      getNotifications(ctx, input as z.infer<typeof GetNotificationsInput>),
  },
  // REMOVED (ticket 53b622fc): export_prompt was deleted here — the
  // whole-board prompt exporter. Its single-task read is covered by
  // get_task and its board render by `vibeflow tasks --get`; no
  // mcpOnlyFields entries remain for it (G5 fails on stale entries).
  {
    name: "pull",
    title: "Pull board",
    description:
      "Pull the online board into the local task store: the inverse of a push. ADDITIVE and never destructive — tasks and files the board holds are added or merged field-by-field into `.vibeflow/`, local-only data is never dropped, and nothing is ever deleted. On a conflicting field the LOCAL value wins by default, except `status`, which follows the remote record (the board is truth for workflow state) unless preferLocal restores local-wins for it; pass preferRemote to let the remote value win on every conflicting field instead. A second pull of an unchanged board is a byte-no-op (unchanged tasks are not rewritten, identical files untouched). Pass dryRun to preview the pull without writing anything. Use it to bring a board's tasks and file bytes local after working in another checkout or on the web; use list_tasks to browse without writing, and push to send local work up.",
    cliRef: {
      command: "pull",
      flags: ["--board", "--out", "--prefer-remote", "--prefer-local", "--dry-run"],
    },
    category: "task-write",
    annotations: {
      // Writes the local task store (new task files, merged records, file
      // bytes), so it is not a read — but it never deletes anything and a
      // re-pull converges to a no-op, so a repeat call is safe.
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      // Fetches the board archive from the SaaS backend over the network.
      openWorldHint: true,
    },
    input: PullInput.shape,
    schema: PullInput.strict(),
    run: (ctx, input) =>
      pullFromBoard(ctx, input as z.infer<typeof PullInput>),
  },
  {
    name: "verify_task",
    title: "Verify task",
    description:
      "Run visual verification on a task with the Playwright engine: it loads the task's annotated page (url + selector) and compares the live element against the baseline captured at annotation time. MUTATES: every run appends a system comment with the outcome — pass dryRun to resolve the id and preview without launching a browser or writing anything. Pass `url` to check a different app URL for this run only, and `timeoutMs` (default 60000, refused VERIFY_TIMEOUT past it) for slow apps. A task with no baseline refuses with E_NO_BASELINE (re-annotate in `vibeflow kanban` to capture one); an unknown id with E_NOT_FOUND. Use it to check an annotated task before review; use update_task's setVerify to record the human verdict (this tool never sets it). Deliberately NO `boardId` field: the verify engine reads the task record and writes its system comment through the local store — it issues no board-scoped request, so a scope field here would silently do nothing; address a board with the other task tools instead.",
    cliRef: {
      command: "verify",
      flags: ["--json", "--url", "--timeout"],
    },
    category: "task-mutate",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: VerifyTaskInput.shape,
    schema: VerifyTaskInput.strict(),
    run: (ctx, input) =>
      verifyTaskOp(ctx, input as z.infer<typeof VerifyTaskInput>),
  },
  {
    name: "start_kanban",
    title: "Start kanban server",
    description:
      "Start the local kanban board server and return the instruction block the CLI prints: the kanban URL, the localhost URL when bound to 0.0.0.0, the agent prompt, and the overlay integration guide. IDEMPOTENT — one server per process; a second call returns the running instance (alreadyRunning:true) instead of fighting for the port. Pass dryRun to report the URLs without binding anything. Call it once before get_integration_guide so the guide carries real URLs; skip it entirely for remote or Docker setups where a localhost server is unreachable.",
    cliRef: {
      command: "kanban",
      flags: ["--port", "--host"],
    },
    category: "server",
    annotations: {
      // Binds a port and starts a process, so it is not a read...
      readOnlyHint: false,
      destructiveHint: false,
      // ...and the singleton makes a repeat call safe.
      idempotentHint: true,
      // Exposes an HTTP server on this machine.
      openWorldHint: true,
    },
    input: StartKanbanInput.shape,
    schema: StartKanbanInput.strict(),
    run: (ctx, input) =>
      startKanban(ctx, input as z.infer<typeof StartKanbanInput>),
  },
  {
    name: "get_integration_guide",
    title: "Get integration guide",
    description:
      "Get the overlay/bookmarklet integration instructions — the text of the /inject page: the script tag to paste, the browser-console snippet, the bookmarklet, and the /inject URL. Works whether or not the server is running; when it is not, the guide is built against the default port and the result says serverRunning:false, so call start_kanban first for real URLs.",
    cliRef: {
      command: "kanban",
      flags: [],
    },
    category: "server",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: GetIntegrationGuideInput.shape,
    schema: GetIntegrationGuideInput.strict(),
    run: (ctx, input) =>
      getIntegrationGuide(ctx, input as z.infer<typeof GetIntegrationGuideInput>),
  },
];
