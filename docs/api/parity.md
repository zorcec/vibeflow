# API v0 parity: local ⇄ hosted

GENERATED — do not edit by hand. Regenerate after any edit to
`docs/api/v0-contract.json`:

```sh
node packages/api-core/scripts/gen-parity-table.mjs
```

`--check` (wired into `packages/cli/tests/unit/api-v0/drift-guards.test.ts`)
fails when this file is stale. Source: `docs/api/v0-contract.json` — the
single source of truth (ticket 0045949e). One row per contract operation
(52).

## Status column

- `identical` — the op carries `parity: "identical"` in the contract:
  both hosts answer the same status and the same response bytes for the
  same request (10 ops today).
- `intentional difference: <reason>` — the contract's `notes` field IS
  the reason, printed verbatim rather than summarized, so the table cannot
  disagree with the contract it comes from. A new op with no `parity`
  field lands here by default — an op can never be silently claimed
  identical.

## Table-wide difference (not repeated on every row)

**Auth.** Local `/api/v0` is unauthenticated (localhost trust — every
local route trusts this machine); hosted requires a session or PAT through
the scope gate. `identical` therefore means byte-equal answers once the
caller is authorized. Unifying auth is explicitly out of scope (ticket
0045949e, "Out of scope: unifying auth").

## Known intentional differences the status column keeps showing

- `send-notification-message` — success bodies diverge per host by each
  host's comment convention (phase 5).
- `open-stream-chat` — transport prefix differs by design: hosted
  `/api/v0/stream/*`, local `/api/stream/*`.
- `list-notifications` — the error envelope on a bad `since` differs
  (phase 1: shared `apiError`).
- Every row also carries the auth difference above.

| op id | method + v0 path | local route | parity status |
| --- | --- | --- | --- |
| list-tasks | GET /api/v0/tasks | GET /api/tasks | intentional difference: v0 returns task summary + counts with { items, nextCursor }; local returns { tasks: [...] } with commentCount/fileCount today. |
| get-task | GET /api/v0/tasks/{id} | GET /api/tasks/:id | intentional difference: Cloud must add GET-by-id (PATCH-only today). Unknown id → 404; malformed id → 400 (local app.param guard). |
| create-task | POST /api/v0/tasks | POST /api/tasks | intentional difference: v0 makes 'selector' optional (annotation is local-only); local requires it today. Write — Phase 3. |
| batch-create-tasks | POST /api/v0/tasks/batch | cloud-only | intentional difference: Ticket b4c525fa: { items: [...] } (max 100/req, named constant V0_BATCH_MAX_ITEMS) runs the single-create validation + quota + plan checks PER ITEM and returns per-item results [{ id } \| { error: { code, message } }] in request order — one bad item never sinks the batch and the ordered array is the idMap the links phase needs. One multi-row insert per chunk; quota consumes per created item; quota-hit items fail per-item with 402 TASK_LIMIT. Runner marks NOT-RUNNABLE locally. |
| batch-preflight | GET /api/v0/tasks/batch | cloud-only | intentional difference: Ticket b4c525fa: reports { maxItems, plan, open/total limit+used+remaining } so the CLI refuses-or-confirms before chunk one instead of discovering the cap mid-push. Scope is reads (probing must not require write); a 404 on old servers doubles as the CLI capability probe. Runner marks NOT-RUNNABLE locally. |
| patch-task | PATCH /api/v0/tasks/{id} | PATCH /api/tasks/:id | intentional difference: Unify the accepted field set with the cloud cliPatchSchema subset. Write — Phase 3. |
| delete-task | DELETE /api/v0/tasks/{id} | DELETE /api/tasks/:id | intentional difference: Local cascade-deletes descendants + child links; cloud adapter must implement or v0 refuses (D7). Write — Phase 3. |
| mark-opened | POST /api/v0/tasks/{id}/opened | POST /api/tasks/:id/opened | intentional difference: Write — Phase 3. |
| mark-expanded | POST /api/v0/tasks/{id}/expanded | POST /api/tasks/:id/expanded | intentional difference: Write — Phase 3. |
| add-link | POST /api/v0/tasks/{id}/links | PATCH /api/tasks/:id | intentional difference: New endpoint shape (biggest genuine gap). Locally links ride on create/update/detach today. Write — Phase 3. |
| remove-link | DELETE /api/v0/tasks/{id}/links/{type}/{target} | POST /api/tasks/:id/detach | intentional difference: Local detach is the pre-image of the typed v0 removal. Write — Phase 3. |
| claim-next | POST /api/v0/tasks/claim-next | cloud-only | intentional difference: No local HTTP handler — local claim lives in core claimNextTaskAtomic + MCP claim_next_task. Cloud needs SELECT FOR UPDATE SKIP LOCKED (Phase 3). Runner marks NOT-RUNNABLE locally. |
| verify-task | POST /api/v0/tasks/{id}/verify | cloud-only | intentional difference: No local HTTP handler — CLI 'vibeflow verify' + --set-verify + MCP verify_task. 'cannot' also writes the '**Cannot verify:**' comment. Runner marks NOT-RUNNABLE locally. |
| list-comments | GET /api/v0/tasks/{id}/comments | GET /api/tasks/:id/comments | identical |
| add-comment | POST /api/v0/tasks/{id}/comments | POST /api/tasks/:id/comments | intentional difference: Author semantics (L1): author preserved verbatim. Write — Phase 3. |
| patch-comment | PATCH /api/v0/tasks/{id}/comments/{commentId} | PATCH /api/tasks/:id/comments/:commentId | intentional difference: Cloud must add. Write — Phase 3. |
| delete-comment | DELETE /api/v0/tasks/{id}/comments/{commentId} | DELETE /api/tasks/:id/comments/:commentId | intentional difference: Cloud must add. Write — Phase 3. |
| list-files | GET /api/v0/tasks/{id}/files | GET /api/tasks/:id/files | identical |
| upload-file | POST /api/v0/tasks/{id}/files | POST /api/tasks/:id/files/:filename | intentional difference: Both multipart and raw body accepted; residual divergence is the allowlist (extension vs MIME) + freemium checks, not the wire encoding. Write — Phase 3. |
| get-file | GET /api/v0/tasks/{id}/files/{fileId} | GET /api/tasks/:id/files/:filename | identical |
| delete-file | DELETE /api/v0/tasks/{id}/files/{fileId} | DELETE /api/tasks/:id/files/:filename | identical |
| put-screenshot | POST /api/v0/tasks/{id}/screenshot | POST /api/tasks/:id/screenshot | intentional difference: Cloud stores as a system file. Write — Phase 3. |
| delete-screenshot | DELETE /api/v0/tasks/{id}/screenshot | DELETE /api/tasks/:id/screenshot | intentional difference: Write — Phase 3. |
| put-baseline | POST /api/v0/tasks/{id}/baseline | POST /api/tasks/:id/baseline | intentional difference: Merges the two local routes (baseline-element + baseline-page) into one envelope. The page-wide sibling handler POST /api/tasks/:id/baseline-page is classified under put-baseline-page. Write — Phase 3. |
| put-baseline-page | POST /api/v0/tasks/{id}/baseline-page | POST /api/tasks/:id/baseline-page | intentional difference: P3-A cutover: the second local baseline handler (POST /api/tasks/:id/baseline-page) keeps its own op — stores { page: { version: 1, elements, capturedAt, truncated } } as the baseline-page.json system file. Scope tasks:write per the published CLI online-mode call. Write — Phase 3. |
| put-auth-state | POST /api/v0/tasks/{id}/auth-state | POST /api/tasks/:id/auth-state | intentional difference: Local-only concept (§2.5) — cloud answers 501 { code: LOCAL_ONLY }. Write — Phase 3. |
| get-project | GET /api/v0/project | GET /api/project | intentional difference: Local { kind: local, name, branch }; cloud { kind: board, ... }. /api/github-url folds into this description. |
| get-me | GET /api/v0/me | GET /api/user | identical |
| get-settings | GET /api/v0/settings | GET /api/settings | identical |
| patch-settings | PATCH /api/v0/settings | POST /api/settings | intentional difference: v0 uses PATCH; local uses POST today. Cloud must add PATCH. Write — Phase 3. |
| get-changelog | GET /api/v0/changelog | GET /api/changelog | identical |
| export-prompt | POST /api/v0/tasks/{id}/prompt | cloud-only | intentional difference: MCP export_prompt REMOVED (ticket 53b622fc, BREAKING) — no MCP tool and no local handler remain. Endpoint unbuilt; runner marks NOT-RUNNABLE locally. Future v0 work must define its own shape. |
| list-tokens | GET /api/v0/tokens | cloud-only | intentional difference: Plan §4.5 account endpoint (not a §1.2 task-surface row, hence planRow 0): cloud-only, no local handler — token management is online-only. Returns rows with prefix, name, scopes, lastUsedAt, expiresAt, revokedAt. |
| create-token | POST /api/v0/tokens | cloud-only | intentional difference: Plan §4.5: {name, scopes, expiresAt?} returns the plaintext vbf_pat_ secret exactly once, plus the prefix-only row. Session-authenticated for bootstrap, or bearer with tokens:manage. |
| revoke-token | DELETE /api/v0/tokens/{id} | cloud-only | intentional difference: Plan §4.5/H1: sets revoked_at; api_tokens is the single authority so revocation is structurally authoritative — no fallback path can authenticate the string. |
| list-boards | GET /api/v0/boards | cloud-only | intentional difference: P3-A cutover: cloud-only, no local HTTP handler (local board listing lives in the workspace tRPC surface). Returns the member boards with the caller's role. |
| get-board | GET /api/v0/boards/{id} | cloud-only | intentional difference: P3-A cutover: membership-scoped — a board the principal is not a member of is 404/403, never a leak. Unknown id → 404. |
| create-board | POST /api/v0/boards | cloud-only | intentional difference: P3-A cutover: mirrors the workspace createWithBoard single source (board + owner membership + default project + kanban board) so a v0 board is immediately task-ready. Write — Phase 3. |
| patch-board | PATCH /api/v0/boards/{id} | cloud-only | intentional difference: P3-A cutover: same field set and NULL-vs-'' icon rule as the workspace update surface. Membership required; settings management may additionally require owner/admin per the role rule. Write — Phase 3. |
| delete-board | DELETE /api/v0/boards/{id} | cloud-only | intentional difference: P3-A cutover: no session-side delete exists to mirror — deletion relies on the schema onDelete:cascade FKs (tasks, comments, files, kanban boards go with the board), the same cascade the task delete op documents per-row (D7). Membership required. Write — Phase 3. |
| mcp-get | GET /mcp | GET /api/mcp | intentional difference: Local /api/mcp mounts POST\|GET\|DELETE; DELETE is session teardown (local-only extension, classified here). Phase 4 for hosted. |
| mcp-post | POST /mcp | POST /api/mcp | intentional difference: See mcp-get. Phase 4 for hosted. |
| list-notifications | GET /api/v0/notifications | GET /api/notifications | intentional difference: Feed bodies are identical local vs hosted (plan phase 3). The ERROR envelope on a bad `since` still differs per host — ticket 0045949e phase 1. |
| list-subscribers | GET /api/v0/notifications/subscribers | GET /api/notifications/subscribers | identical |
| register-subscriber | POST /api/v0/notifications/subscribers | POST /api/notifications/subscribers | identical |
| remove-subscriber | DELETE /api/v0/notifications/subscribers/{id} | DELETE /api/notifications/subscribers/:subscriberId | identical |
| send-notification-message | POST /api/v0/notifications/message | POST /api/notifications/message | intentional difference: Refusals share codes on both hosts. Success bodies DIVERGE by design of each host's comment convention: hosted answers the bare serialized comment, local answers {success, comment, agent} — known drift, ticket 0045949e phase 5. |
| open-stream-chat | POST /api/v0/stream/agents/{agentId}/chats | POST /api/stream/agents/:agentId/chats | intentional difference: Transport difference by design: the hosted surface is /api/v0/stream/*, the local board serves /api/stream/*, and the CLI/UI branch on mode. Refusals: 404 STREAM_AGENT_UNKNOWN, 409 STREAM_AGENT_OFFLINE on both. |
| list-agents | GET /api/v0/agents | GET /api/v0/agents | intentional difference: One shape on both surfaces (ADR-0008): the local board reads .vibeflow/agents.json, the hosted board reads its agents table; `live` is computed at read time and never stored. Each row also carries `harness` + `harnessVersion` — a stored ROW fact for drift (P4-3), never presence: an unmeasured row answers null and every surface renders it `unknown`, never a version and never `up to date`. Each row also carries `notificationFilter` (`filter \| null`, derived from `settings.notify.filter`): the follower's BOARD rung (P3-2). Null means the board said NOTHING — never a substituted shipped default — because the follower's precedence (flag > machine file > user file > board > shipped default) has to be able to tell silence from a stated default. ROW ORDER is part of the contract (ADR-0008 item 6, ticket broce76v): the FRONT DOOR (the board's orchestrator) comes FIRST — it is a routing decision, not a row like the others — then every other agent by name CASE-INSENSITIVELY, compared by UTF-16 code unit so two hosts with different ICU data cannot page the same board differently. The shared comparator is `compareAgentsForList`. Each row also carries `model` (`string \| null`, derived from `settings.model`): the per-agent harness model override, `null` meaning the harness default — never absent and never a substituted default, because the CLI spawn passes `--model` only when a model is actually set. The row's field set and order are `AGENT_WIRE_FIELDS`, answered by list, get, create and patch alike. |
| create-agent | POST /api/v0/agents | POST /api/v0/agents | intentional difference: Defaults to worker. The created row answers the SAME field set as a listed one (`AGENT_WIRE_FIELDS`, `notificationFilter` included — `null` when the row stores none), so the shape cannot depend on which verb produced it (ADR-0008 item 6). Refusals: 422 AGENT_NAME_INVALID for a name that fails validation (empty after normalisation, over 64 characters, control characters) — a validation refusal, because nothing is taken; 422 AGENT_MODEL_INVALID for an unusable model override (empty after trimming, over 120 characters, control characters or inner whitespace — one token, stored at `settings.model`); 409 AGENT_NAME_TAKEN for a real duplicate; 409 ORCHESTRATOR_EXISTS for a second orchestrator; 409 LOCAL_TEAM_FULL on the LOCAL surface only, whose team is capped at one orchestrator + one worker (a third agent is refused at the registry writer, and a board that already holds more keeps every row — the hosted board runs an unlimited team and never answers that code). Never a 500 from the unique index. |
| update-agent | PATCH /api/v0/agents/{agentId} | PATCH /api/v0/agents/:agentId | intentional difference: Promotion demotes the incumbent in the same transaction, so a board never has two orchestrators and never has none. Answers the same field set as list/create (`AGENT_WIRE_FIELDS`, `notificationFilter` included) so the field's presence cannot depend on which verb produced the row; an unusable rename is 422 AGENT_NAME_INVALID, an unusable `model` is 422 AGENT_MODEL_INVALID, and a duplicate is 409 AGENT_NAME_TAKEN, exactly as on create. `model` (string) sets the per-agent harness model override at `settings.model`, `model: null` clears it back to the harness default — `notify`, `role` and other settings keys are untouched. |
| delete-agent | DELETE /api/v0/agents/{agentId} | DELETE /api/v0/agents/:agentId | intentional difference: 409 AGENT_STREAMING for a live agent (stop it first); its tickets unassign back to the pool in the same act. |
