# CLI/MCP contract coverage

This directory is the public, metadata-derived contract ledger for the CLI
command surface and the local MCP tool surface. Nothing here is hand-written
per command or tool: every entry comes from the same sources the product
reads at runtime, and the guard fails when the committed artifacts drift.

## Files

| File | Purpose |
| --- | --- |
| `docs/contracts/cli-mcp-ledger.json` | Deterministic ledger: one normalized CLI entry per command/subcommand and one MCP entry per tool, plus source digests, exit codes, deliberate-exception classifications and a v0 contract summary. |
| `docs/contracts/cli-mcp-cases.json` | Generated table-driven case manifest. Each case points at one ledger entry (`entryId`), carries the stable `testId` prefix and describes the probe the real-subprocess harness executes. |
| `packages/cli/tests/e2e/contract-*.generated.test.ts` | Generated Vitest specs for the case manifest. Executed by `test:contract` (and by `test:e2e` after the main e2e pool) in the low-concurrency `vitest.contract.config.ts` lane (max 2 forks). |
| `packages/cli/tests/e2e/contract-harness.ts` | Hand-written runner support. Spawns the real built CLI (`dist/index.js`) and the real local stdio MCP server (`vibeflow mcp --project <tmp>`) in isolated temporary project/HOME directories. |

## Commands

```bash
# Regenerate the ledger, case manifest and specs after metadata changes
node scripts/generate-cli-mcp-ledger.mjs

# Drift guard: fail when the committed artifacts are stale
node scripts/generate-cli-mcp-ledger.mjs --check

# Coverage + cross-check guard (also runs in .husky/pre-push)
node scripts/check-contract-coverage.mjs
pnpm run contract:check

# Run only the generated contract specs in their own low-concurrency lane
# (also run by test:e2e after the main e2e pool)
pnpm run test:contract
pnpm --filter @vibeflow-tools/cli run build   # required before the specs: they spawn dist/index.js
```

The generated specs are behavioral-only: real child processes, real stdio
JSON-RPC, temporary project stores cleaned up after each case, no mocks, no
browser. Mutation testing is not part of this gate (on-request only).

## Sources

The ledger is built from these public, read-only sources:

- `packages/cli/src/index.ts` — command tree, flags, option arity, choices,
  positionals and descriptions (TypeScript AST, never executed).
- `packages/cli/src/core/operation-registry.gen.json` — generated registry
  facts, cross-checked against `index.ts` and the MCP manifest. The registry
  generator now extracts `.option()` AND `.requiredOption()` so the facts match
  live `--help`.
- `packages/api-core/src/mcp-tools.ts` — `MCP_TOOL_DECLARATIONS`, the Zod input
  schemas, `CLI_ONLY_MCP_TOOLS` and `HOSTED_MCP_TOOL_DECLARATIONS`. The Zod
  schemas are converted to the same draft-07 JSON schema `tools/list` returns.
- `packages/cli/src/mcp/manifest.ts` — the local tool manifest,
  `intentionallyNotExposed` (CLI-only commands/flags with reasons) and
  `mcpOnlyFields` (MCP-only fields with reasons).
- `packages/cli/tool-catalog.json` — must be the exact projection of the
  manifest.
- `docs/api/v0-contract.json` — operation count, local-backed split, local-only
  routes and non-API carve-outs, recorded as a reference summary and file hash.
- `packages/cli/src/core/exit-codes.ts` — the numeric `ExitCode` contract.

Cross-checks fail hard on: registry/index disagree, registry/manifest/schema
disagree, catalog/manifest disagree, an MCP `cliRef` pointing at a missing
command or flag, an unclassified CLI command (neither mapped nor listed in
`intentionallyNotExposed.commands`), an exception entry that no longer resolves
or carries no reason, a local/remote surface partition mismatch, or a mutating MCP
tool with no `dryRun` preview.

`MCP_TOOL_DECLARATIONS` intentionally does not carry every local-only tool;
the ledger records this fact per tool (`declaredInApiCore`,
`declarationParity`) instead of silently merging the two sources. Tools absent
from `MCP_TOOL_DECLARATIONS` must be declared in `CLI_ONLY_MCP_TOOLS`.

## Ledger schema (schemaVersion 1)

Top-level keys:

- `schemaVersion` — `1`.
- `generator` — the script that produced the file.
- `sources` — `{ path, metadataSha256 }` (or `{ path, fileSha256 }` for
  `v0-contract.json`) for each source. Hashing extracted metadata means a
  comment-only edit does not churn the ledger, while any metadata change does.
- `exitCodes` — `{ SUCCESS, GENERAL, USAGE, NOT_FOUND, AUTH, CONFLICT }`.
- `summary` — counts used by the guard and handoff reports.
- `v0Contract` — `{ fileSha256, summary, operations, localOnly,
  nonApiCarveOuts }` derived from `docs/api/v0-contract.json`.
- `classifications` — the deliberate exceptions:
  - `intentionallyNotExposed.commands` / `.flags` with reasons;
  - `mcpOnlyFields` with reasons;
  - `cliOnlyMcpTools`;
  - `declaredInApiCoreMissing`;
  - `declarationParity` per tool.
- `entries` — sorted deterministically (`cli` entries by command path, then
  `mcp` entries by tool name).

Each entry has `id` (`cli:<command>` or `mcp:<tool>`), `testId`
(`contract.cli-<dashed-command>` or `contract.mcp-<tool>`) and `kind`.

CLI entry fields:

- `command`, `description`, `hidden`;
- `flags[]` — `{ name, takesValue, required, valueOptional?, valueLabel?,
  choices? }`, sorted by flag name;
- `positionals[]` — declared positional labels in order;
- `mcpTools[]` — manifest tools whose `cliRef.command` names this command;
- `cliRefFlags[]` — union of those tools' `cliRef.flags`;
- `exclusion` — `{ kind: "mcp-exposed" | "cli-only" |
  "mapped-with-cli-only-surface" | "unclassified", reason }`;
- `flagExclusions` — intentionally-unexposed flags for the command with reasons;
- `operationIds[]` — operation-registry rows that reference the command.

MCP entry fields:

- `tool`, `title`, `descriptionSha256`, `category`, `annotations`;
- `inputSchema` — canonical draft-07 JSON schema exactly as `tools/list`
  renders it (including `additionalProperties: false` from `.strict()`);
- `cliRef` — `{ command, flags }`;
- `cliOnly`, `hostedExposed`, `declaredInApiCore`, `declarationParity`;
- `operationRows[]` — registry parity metadata (`id`, `mode`, `requirement`,
  `mapping`).

## Generated case matrix

Every ledger entry gets at least these cases, all traceable by title prefix
`[<testId>] `:

- CLI entries: `--help` rendering of the command and every flag; unknown option
  refused with clean stdout; missing required positional/option; a value flag
  without its value; off-list choice for an enum flag; safe read-only happy
  paths for commands that have no interactive/server/mutating side effect.
- MCP entries: `tools/list` title, description hash, annotations and schema
  equality; schema-derived invalid arguments (unknown field, missing required,
  wrong type, enum off-wire, min/max bounds, string length, format, item type)
  expected to answer with `-32602`; a real safe call (`{}`/missing-id for
  read-only tools, `dryRun: true` for mutating tools); live `cliRef` command and
  flag presence in `--help`.
- Shared behavior: CLI stateful CRUD lifecycle with unique temp data, comment,
  attach/get-file and delete read-back; semantic exit codes (0/1/2/3/4/5) with
  JSON envelopes on the right stream; spawned stdio MCP initialize/tools/list
  with pure JSON-RPC stdout and clean EOF exit; bundled OpenAPI operation count
  equals the v0 contract; MCP stateful lifecycle (create/read/update/comment/
  attach/get-file/claim/notifications); CLI↔MCP parity across shared task
  operations (create/list/get/update/comment/attach/get-file/claim/delete).

Tests that would need a browser, a long-running server or a real mutation
without `dryRun` are deliberately not executed as "happy paths"; their command
surface is still covered by help/parse refusal cases and the dedicated stateful
cases above. Interactive/server commands are never invoked beyond `--help` or
a parse error.

## Handoff for downstream consumers

- Stable identifiers are `id` and `testId`; use `testId` to map a generated
  test title back to a ledger entry.
- `classifications` and each entry's `exclusion`/`flagExclusions` explain every
  deliberate CLI-only or MCP-excluded surface instead of omitting it.
- `operationRows` links MCP tools to operation-registry parity rows; the
  `v0Contract` section is a reference summary only — the OpenAPI document and its drift gates live in
  `docs/api/` and remain owned by that contract.
- Do not hand-edit any generated file. Change the source metadata (or
  intentional-exception reason), regenerate, run the coverage guard, and commit
  the ledger + case manifest + specs together.
