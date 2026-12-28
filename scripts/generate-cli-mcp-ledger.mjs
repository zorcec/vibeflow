#!/usr/bin/env node
/**
 * Generate the CLI/MCP contract ledger + table-driven case manifest + specs.
 *
 * Usage:
 *   node scripts/generate-cli-mcp-ledger.mjs            # write outputs
 *   node scripts/generate-cli-mcp-ledger.mjs --check    # fail when stale
 *
 * Sources (all public, all read-only):
 *   - packages/cli/src/index.ts (command tree, flags, positionals, choices)
 *   - packages/cli/src/core/operation-registry.gen.json (+ the generator's
 *     own requiredOption support, so the generated registry covers every
 *     option the live help renders)
 *   - packages/api-core/src/mcp-tools.ts (MCP_TOOL_DECLARATIONS, Zod schemas,
 *     CLI_ONLY_MCP_TOOLS)
 *   - packages/cli/src/mcp/manifest.ts (local tool manifest + deliberately
 *     unexposed commands/flags + MCP-only fields)
 *   - packages/cli/tool-catalog.json
 *   - docs/api/v0-contract.json
 *   - packages/cli/src/core/exit-codes.ts
 *
 * Nothing here talks to the network or launches a process.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  REPO_ROOT,
  generateOutputs,
  OUTPUT_PATHS,
} from "./lib/cli-mcp-metadata.mjs";

const check = process.argv.includes("--check");

try {
  const { ledger, cases, outputs } = await generateOutputs();
  if (check) {
    const stale = [];
    for (const [rel, content] of outputs) {
      let current = null;
      try {
        current = readFileSync(join(REPO_ROOT, rel), "utf-8");
      } catch {
        current = null;
      }
      if (current !== content) stale.push(rel);
    }
    if (stale.length > 0) {
      console.error(
        "CLI/MCP contract artifacts are stale — run node scripts/generate-cli-mcp-ledger.mjs and commit the result:\n" +
          stale.map((p) => `  - ${p}`).join("\n"),
      );
      process.exit(1);
    }
    console.log(
      `CLI/MCP contract artifacts are current (${ledger.entries.length} ledger entries, ${cases.cases.length} contract cases).`,
    );
  } else {
    for (const [rel, content] of outputs) {
      const abs = join(REPO_ROOT, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
    console.log(
      `wrote ${OUTPUT_PATHS.ledger} (${ledger.entries.length} entries: ${ledger.summary.cliCommands} CLI commands / ${ledger.summary.cliFlags} flags, ${ledger.summary.mcpTools} MCP tools) and ${cases.cases.length} contract cases across ${OUTPUT_PATHS.specs.length} specs.`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
