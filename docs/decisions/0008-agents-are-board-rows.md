# ADR-0008: an agent is a durable board row; presence is never stored

- Status: accepted
- Date: 2026-12-12
- Governed: `packages/shared/src/agent-registry.ts`, `packages/cli/src/core/agents/registry.ts`
- Reviewed: 2026-12-19 (the header front-door chip is replaced by the chat badge — a chat glyph and the agent's name, no presence dot — and it is shown only while the orchestrator is connected; an offline or seed-only front door renders no header badge, and the Team panel simplified to compact rows. Item 5 is unchanged: the front door is still a decision, never an inference; owner decision, ticket zbkc70peszl0dmts6ur0htwo)
- Reviewed: 2026-12-18 (per-agent model re-read: `settings.model` on the existing row, never a column; on the wire as `model: string | null` from `serializeAgentRow`; validated once in shared as `AGENT_MODEL_INVALID`. Item 6, decision unchanged, ticket kgtbuivd15bds6rz4o2t1xdi)
- Reviewed: 2026-12-13 (item 6 now covers the WIRE, not just the shape: the row's field SET and ORDER are enumerated once (`AGENT_WIRE_FIELDS`, answered by one `serializeAgentRow` for list/create/patch), the status for every refusal code is decided once (`AGENT_ERROR_STATUS`, so an unusable name is `422 AGENT_NAME_INVALID` and 409 is left to real collisions), and the row ORDER is stated (`compareAgentsForList`: front door first, then name case-insensitively) — a parity probe had found five differences, all on the local side; item 6, decision unchanged, ticket broce76v)
- Reviewed: 2026-12-13 (the row's `settings.notify.filter` is now ON THE WIRE as `notificationFilter`, derived on both surfaces from the same shared reader and `null` when the row stores none — a follower's precedence cannot tell "the board said nothing" from "the board said the default" if a default is substituted here; item 6, decision unchanged, ticket o9mauj2m0wi5u9q2ib6uicgn)
- Reviewed: 2026-12-13 (the BOARD IDENTITY a command acts as is resolved by ONE rule with two
  sources, in this order: `$VIBEFLOW_ACTOR`, then the LIVE ATTACH this project holds
  (`.vibeflow/pi-extension.lock` — same project, live pid, one name, and never the `pi-<pid>`
  alias an unnamed attach writes). Before this, `agents run --name Ada` registered Ada and then
  `tasks --mine` / `claim_next_task` / `steer_agent` refused with "VIBEFLOW_ACTOR is not set":
  the identity was on disk and the CLI would not read it — one rule, two sources again. The
  refusal-free paths now print the source (`identity: env` / `identity: attach`) so a wrong
  identity is traceable; item 2 is unchanged — presence is still computed, the LOCK is a
  local process fact, never a stored row. Ticket prrdscuqf4cr1rgwao81lc6b)
- Reviewed: 2026-12-13 (create-time defaults are part of the contract: `notify` now defaults BY ROLE in the SHARED module, `defaultNotifyForRole` — a worker is created muted, the orchestrator woken — because the local writer applied a flat `true` while the hosted route defaulted by role, so one act produced two rows on two surfaces; item 6, decision unchanged, ticket d4ma9souslh44k6c7dy6wqh8)
- Reviewed: 2026-12-13 (the registry document now ALSO carries the board's BRIEF — the standing instructions, authored on the board and injected once at session start (P5-1). Item 7 is unchanged and now says so explicitly: a brief is an ARTIFACT that is read, not a message that is sent, so it adds no recipient, no queue and no delivery. Every registry writer now SPREADS the document instead of rebuilding `{version, agents}`, because a rebuilt document silently deleted the authored brief; item 6, decision unchanged, ticket kw31rp8c2qnxxbutwon0ls6i)
- Reviewed: 2026-12-13 (item 3 now covers the SOCKET, not just the row: a name that is ALREADY LIVE is refused `409 AGENT_ALREADY_LIVE` and the FIRST session keeps it, decided once in `liveAgentConflict` so the local board and the hosted ws service cannot answer differently; item 3, decision unchanged, ticket gd138fcr)
- Reviewed: 2026-12-13 (the TEAM PANEL now shows the sockets that have no row — a pi attach under an ALIAS (`pi-1479`) streams and is chatable but registers nothing, and deleting the Watching badge left it invisible in the UI. The section lists them from the same subscriber roster the badge read, with the same chat entry a row has; it writes NOTHING (item 2: presence is still computed per read, and `agents.json` is byte-identical after a panel read), and an agent that HAS a row is still shown once, as a row, never twice. Items 2 and 5, decision unchanged, ticket o7o4oj8sn3djgfr0j3wavbuq)
- Reviewed: 2026-12-12
- Reviewed: 2026-12-18 (the per-agent MODEL is the same rule one field further: stored as optional configuration at `settings.model` (never a column — absent means the harness default), derived onto the wire as `model: string | null` by `agentModelFromSettings`/`serializeAgentRow` alongside `notificationFilter` so both surfaces read one field, validated once in shared as `AGENT_MODEL_INVALID` (422 — one token, max 120, no control characters or inner whitespace), and applied by the CLI spawn as `--model <value>` with no flag when absent. Item 6, decision unchanged, ticket kgtbuivd15bds6rz4o2t1xdi)
- Decided by: owner (epic a7omn95kthrhx8nm3ef4s1hv)

## Background

The board knew which agents existed only by inference: which sockets had
connected, which registration had not yet timed out, which name a chat resolved
to. Nothing durable said *these are the agents of this board*. The consequences
were not cosmetic:

- a registration outlived its process, so a dead agent still looked live — the
  "working on X" that never stops;
- a name was whatever a process called itself that day, so chat and routing
  could land on two different agents with the same name;
- "who is the orchestrator?" had no answer that survived a restart, so the front
  door was guessed from presence — *the streaming one is probably it* — which
  hands the front door to whichever worker happened to be busy.

The obvious fix (store a last-seen timestamp, keep an agent chat log) reproduces
the first bug with a nicer label and adds a second channel that drifts from the
record a human reads. So the model is inverted instead.

## Decision

1. **An agent is a ROW.** `id`, `name`, `role` (`orchestrator`|`worker`),
   `harness` (`pi`|`hosted`|`custom`), `harnessVersion`, `notify`, `settings`,
   timestamps. A row exists whether or not any process is running.
2. **Presence is ephemeral and COMPUTED.** Liveness comes from the socket
   registry at read time; it is never a column and never written. There is no
   `last_seen_at`, no `status`, no "working on X" — that state belongs to the
   board's tickets and leases. A row with no live socket reads `offline`.
3. **A name is an identifier.** `(board, lower(name))` is unique, and the name
   is whitespace-collapsed once in `normalizeAgentName` so a mention, a CLI
   argument and a copied name agree with the index. Chat and `delegate_task`
   address an agent by name; two rows called "Ana" are a routing ambiguity, so
   the WRITE is refused with `AGENT_NAME_TAKEN`. A name that is not USABLE at
   all — empty after normalisation, over the limit, control characters — is a
   different fact and carries `AGENT_NAME_INVALID` (422): nothing is taken, so a
   conflict code would name the wrong fix.
   The identifier rule also governs the SOCKET, which is where it was missing:
   a second session that presents a name that is ALREADY LIVE is refused
   `AGENT_ALREADY_LIVE` (409) and the FIRST socket keeps the row, decided once in
   `liveAgentConflict` so both surfaces answer identically. Last-wins would let
   any machine take an agent over by reconnecting, and the loser — still
   heartbeating into a connection nobody reads — was never told. The name is
   freed by a closed socket or an expired heartbeat, never by a rival.
4. **One orchestrator per board.** Creating a second is refused
   (`ORCHESTRATOR_EXISTS`). Changing the front door is a PROMOTION that demotes
   the previous orchestrator in the same write — a swap, never a gap, never two.
   The demoted agent keeps its id, its assignments and its chat: the front door
   is a routing decision, not a work container.
5. **The front door is a decision, not an inference.** Resolution order lives in
   one function (`resolveFrontDoor`): the registry's orchestrator wins,
   `frontAgent` is only a bootstrap seed, and no decision is `null` — which
   renders NO header chip at all: the roster is the Team panel (the header's
   Watching badge was deleted, ticket g0m65q4f79wpmvoj9dbooyte, because it was a
   second, thinner view of the same agents). Presence is never a tiebreak.
6. **One contract, both surfaces.** The local board (`.vibeflow/agents.json`)
   and the hosted v0 API expose the same shape from the same module, so the
   shared Team panel and chip cannot drift between them. The local store
   enforces the same refusals and refuses to overwrite a corrupt file rather than
   reading it as empty — a silent reset deletes agents a human created. That
   includes the CREATE-TIME defaults: a default that one writer applies and the
   other does not is the same drift one level down, so `notify` defaults by ROLE
   in `defaultNotifyForRole` (`orchestrator` woken, `worker` muted) and no writer
   states its own flat value. It also fixes the ANSWER a reader gets: the row's
   field set is enumerated once (`AGENT_WIRE_FIELDS`, one `serializeAgentRow`),
   the status for each refusal code is decided once (`AGENT_ERROR_STATUS`), and
   the row order is stated once (`compareAgentsForList`: **front door first**,
   then name case-insensitively) — because the front door is a routing decision,
   not a row like the others, and an unstated order reorders the same board
   depending on where it is opened.
7. **The ticket is the artifact.** Agent-to-agent coordination is tool calls —
   `delegate_task` (a handoff IS a ticket), `steer_agent` (live, downward only),
   `list_agents`, `list_tasks(assignee/mine/changedSince)`. There is no message
   store, no inbox, no `message_agent`, no agent-to-agent socket. A steer to a
   non-live worker degrades to assigning or editing the ticket; it never queues
   a message. A blocked worker sets the ticket `blocked` with its question as the
   reason and releases the lease.
   The BOARD's own standing instructions are an ARTIFACT of the board, not a
   message on this channel: they are stored beside the rows (the local twin keeps
   them in `.vibeflow/agents.json`), authored and edited on the board, and
   injected ONCE at session start by whoever attaches — labelled with its source,
   so an instruction is traceable to the board's brief or to one ticket's
   `## Brief`. Nothing is written back when they are read, which is what keeps a
   resumed session from stacking copies.
8. **Removal is manual and only for inactive agents.** A streaming agent is
   stopped first; its tickets unassign back to the pool. Removing the
   orchestrator is ALLOWED — the board simply has no front door afterwards and
   the header shows no chip (the roster stays in the Team panel, so nothing is
   lost); refusing it would trap a board with an unwanted orchestrator.

## What follows from it

Adding a stored presence field, deriving the front door from liveness, allowing a
second orchestrator, making the name non-unique, or reintroducing a messaging
channel must revisit this ADR in the same commit. The hosted half (who reports
presence, credential model, budget and kill switch) is governed by the private
ADR-0022 and must not contradict items 1–8 here.

## Pins

- Pins: `packages/shared/src/__tests__/agent-registry.test.ts`
- Pins: `packages/cli/tests/unit/agent-registry.test.ts`
- Pins: `packages/cli/tests/integration/stream-agent-identity.test.ts` (one name, one live session — local board)
- Pins: `packages/cli/tests/unit/core/agent-identity.test.ts` (the board identity: env → live attach → none, and a stale lock is not trusted)
- Pins: `packages/ui/src/kanban/components/__tests__/use-live-sessions.test.tsx` (a session is SHOWN, never written: presence is read per open, and an agent with a row never appears twice — ticket o7o4oj8sn3djgfr0j3wavbuq)
