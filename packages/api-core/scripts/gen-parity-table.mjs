#!/usr/bin/env node
/**
 * Generate docs/api/parity.md — the local ⇄ hosted parity table (ticket
 * 0045949e, acceptance item "a single table lists every route").
 *
 * Source: docs/api/v0-contract.json ONLY, so the table cannot drift by hand:
 *   - method + v0 path  → op.method / op.v0Path
 *   - local route       → op.local (or "cloud-only" when there is none)
 *   - status            → `identical` when the op carries
 *     `parity: "identical"` in the contract; otherwise
 *     `intentional difference: <notes>` — the contract's own per-op reason,
 *     printed verbatim (never summarized) so the table can never disagree
 *     with the contract it is generated from.
 *
 * The `parity` field is the classification ledger; `notes` is the prose
 * reason. A new op with no `parity` field defaults to the DIFFERENCE bucket
 * — conservative: a new op can never be silently claimed identical.
 *
 * Usage: node scripts/gen-parity-table.mjs [--check]
 *   --check exits non-zero and names the file that would change.
 *
 * Zero dependencies (node builtins only). Deterministic: row order follows
 * the contract, so re-running emits byte-identical bytes.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..", "..");
const CONTRACT_PATH = join(REPO_ROOT, "docs", "api", "v0-contract.json");
const OUT_PATH = join(REPO_ROOT, "docs", "api", "parity.md");

/** Markdown table cell: escape the one character that would split the row. */
function cell(value) {
  return String(value).replace(/\|/g, "\\|");
}

function statusFor(op) {
  if (op.parity === "identical") return "identical";
  return `intentional difference: ${op.notes}`;
}

function render(contract) {
  const rows = contract.operations.map(
    (op) =>
      `| ${cell(op.id)} | ${cell(`${op.method} ${op.v0Path}`)} | ${
        op.local ? cell(`${op.local.method} ${op.local.path}`) : "cloud-only"
      } | ${cell(statusFor(op))} |`,
  );
  const identical = contract.operations.filter(
    (op) => op.parity === "identical",
  ).length;
  return `# API v0 parity: local ⇄ hosted

GENERATED — do not edit by hand. Regenerate after any edit to
\`docs/api/v0-contract.json\`:

\`\`\`sh
node packages/api-core/scripts/gen-parity-table.mjs
\`\`\`

\`--check\` (wired into \`packages/cli/tests/unit/api-v0/drift-guards.test.ts\`)
fails when this file is stale. Source: \`docs/api/v0-contract.json\` — the
single source of truth (ticket 0045949e). One row per contract operation
(${contract.operations.length}).

## Status column

- \`identical\` — the op carries \`parity: "identical"\` in the contract:
  both hosts answer the same status and the same response bytes for the
  same request (${identical} ops today).
- \`intentional difference: <reason>\` — the contract's \`notes\` field IS
  the reason, printed verbatim rather than summarized, so the table cannot
  disagree with the contract it comes from. A new op with no \`parity\`
  field lands here by default — an op can never be silently claimed
  identical.

## Table-wide difference (not repeated on every row)

**Auth.** Local \`/api/v0\` is unauthenticated (localhost trust — every
local route trusts this machine); hosted requires a session or PAT through
the scope gate. \`identical\` therefore means byte-equal answers once the
caller is authorized. Unifying auth is explicitly out of scope (ticket
0045949e, "Out of scope: unifying auth").

## Known intentional differences the status column keeps showing

- \`send-notification-message\` — success bodies diverge per host by each
  host's comment convention (phase 5).
- \`open-stream-chat\` — transport prefix differs by design: hosted
  \`/api/v0/stream/*\`, local \`/api/stream/*\`.
- \`list-notifications\` — the error envelope on a bad \`since\` differs
  (phase 1: shared \`apiError\`).
- Every row also carries the auth difference above.

| op id | method + v0 path | local route | parity status |
| --- | --- | --- | --- |
${rows.join("\n")}
`;
}

const contract = JSON.parse(readFileSync(CONTRACT_PATH, "utf-8"));
const out = render(contract);

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(OUT_PATH, "utf-8");
  } catch {
    current = "";
  }
  if (current !== out) {
    console.error(
      `docs/api/parity.md is stale — run: node packages/api-core/scripts/gen-parity-table.mjs`,
    );
    process.exit(1);
  }
  console.log("docs/api/parity.md fresh");
} else {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, out);
  console.log(`wrote docs/api/parity.md (${contract.operations.length} ops)`);
}
