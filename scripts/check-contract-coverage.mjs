#!/usr/bin/env node
/**
 * Contract coverage + metadata drift guard for the public CLI/MCP surface.
 *
 * WHAT it proves, fail-closed:
 *   1. The committed ledger, case manifest and generated specs match the
 *      current public sources byte-for-byte (any metadata change without a
 *      regenerate fails — the same check as generate-cli-mcp-ledger --check).
 *   2. Every ledger entry is covered by the generated case manifest with
 *      the required case kinds (help/unknown-flag/required/value/choice for
 *      CLI entries; tools/list/invalid-args/call/cliRef for MCP tools;
 *      lifecycle/exit-code/parity cases where the contract requires them).
 *   3. No orphan cases: every case points at a real ledger entry and its
 *      title carries that entry's stable test id.
 *   4. The cross-source invariants pass (operation-registry vs index.ts,
 *      manifest vs catalog vs api-core declarations, cliRef validity,
 *      intentional-exception reasons resolve to real commands/flags/fields,
 *      every mutating tool exposes a dryRun preview).
 *
 * Usage: node scripts/check-contract-coverage.mjs
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REPO_ROOT,
  OUTPUT_PATHS,
  generateOutputs,
  requiredCaseKinds,
} from "./lib/cli-mcp-metadata.mjs";

const problems = [];

let generated;
try {
  generated = await generateOutputs();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

// 1. Committed artifacts must be byte-identical to the current sources.
for (const [rel, expected] of generated.outputs) {
  const abs = join(REPO_ROOT, rel);
  let current = null;
  try {
    current = readFileSync(abs, "utf-8");
  } catch {
    current = null;
  }
  if (current !== expected) {
    problems.push(`stale generated artifact: ${rel} (run node scripts/generate-cli-mcp-ledger.mjs)`);
  }
}

const { ledger, cases } = generated;
const entriesById = new Map();
for (const entry of ledger.entries) {
  if (entriesById.has(entry.id)) problems.push(`duplicate ledger entry id: ${entry.id}`);
  entriesById.set(entry.id, entry);
}
const casesByEntry = new Map();
const caseIds = new Set();
for (const c of cases.cases) {
  if (caseIds.has(c.id)) problems.push(`duplicate case id: ${c.id}`);
  caseIds.add(c.id);
  const entry = entriesById.get(c.entryId);
  if (!entry) {
    problems.push(`orphan case ${c.id}: entryId ${c.entryId} is not in the ledger`);
    continue;
  }
  if (!c.title.startsWith(`[${entry.testId}] `)) {
    problems.push(`case ${c.id} title does not start with [${entry.testId}] `);
  }
  if (!casesByEntry.has(c.entryId)) casesByEntry.set(c.entryId, []);
  casesByEntry.get(c.entryId).push(c);
  if (!cases.files.includes(c.file)) {
    problems.push(`case ${c.id} targets unknown generated spec file ${c.file}`);
  }
}

// 2. Every ledger entry must be covered with its required kinds.
for (const entry of ledger.entries) {
  const entryCases = casesByEntry.get(entry.id) ?? [];
  const kinds = new Set(entryCases.map((c) => c.kind));
  for (const required of requiredCaseKinds(entry, ledger)) {
    if (!kinds.has(required)) {
      problems.push(`uncovered ledger entry ${entry.id}: missing required case kind ${required}`);
    }
  }
}

// 3. Every generated spec file must exist and carry at least one case.
for (const file of cases.files) {
  const rel = `packages/cli/tests/e2e/${file}`;
  const abs = join(REPO_ROOT, rel);
  if (!existsSync(abs) && !generated.outputs.has(rel)) {
    problems.push(`generated spec file missing: ${rel}`);
  }
  if (!cases.cases.some((c) => c.file === file)) {
    problems.push(`generated spec file has no cases: ${rel}`);
  }
}

// 4. Sanity: the known-kinds set stays closed (a typo in a case kind would
// otherwise silently skip dispatch in the harness).
const KNOWN_CASE_KINDS = new Set([
  "cli-help",
  "cli-unknown-flag",
  "cli-missing-required",
  "cli-missing-value",
  "cli-invalid-choice",
  "cli-happy",
  "cli-lifecycle",
  "cli-exit-codes",
  "cli-parity",
  "cli-mcp-stdio",
  "cli-v0-openapi",
  "cli-refusal-envelope",
  "mcp-tools-list",
  "mcp-invalid-args",
  "mcp-call",
  "mcp-cli-ref",
  "mcp-lifecycle",
]);
for (const c of cases.cases) {
  if (!KNOWN_CASE_KINDS.has(c.kind)) {
    problems.push(`case ${c.id} uses unknown kind ${c.kind}`);
  }
}

if (problems.length > 0) {
  console.error(
    "✗ CLI/MCP contract coverage check failed:\n" +
      [...new Set(problems)].map((p) => `  - ${p}`).join("\n"),
  );
  process.exit(1);
}

const cliEntries = ledger.entries.filter((e) => e.kind === "cli").length;
const mcpEntries = ledger.entries.filter((e) => e.kind === "mcp").length;
const byKind = {};
for (const c of cases.cases) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
console.log(
  `✓ CLI/MCP contract coverage: ${cliEntries} CLI commands and ${mcpEntries} MCP tools covered by ${cases.cases.length} generated cases across ${cases.files.length} specs ` +
    `(${Object.entries(byKind)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, n]) => `${k}=${n}`)
      .join(", ")}).`,
);
console.log(
  `  ledger: ${OUTPUT_PATHS.ledger}; cases: ${OUTPUT_PATHS.cases}; sources: ${Object.keys(ledger.sources).join(", ")}.`,
);
