import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";

/**
 * Generated CLI/MCP contract lane.
 *
 * Separate from vitest.e2e.config.ts on purpose: every generated case spawns
 * real CLI/MCP child processes, and running that spawn-heavy work inside the
 * 8-fork e2e pool starved both the contract cases and the existing e2e suite
 * (30s timeout failures across unrelated files). This lane is capped at two
 * forks and runs after the main pool as part of `test:e2e`, or alone via
 * `test:contract`.
 *
 * Mirror vitest.e2e.config.ts: the built CLI is spawned, and the in-process
 * version define keeps the config shape identical if a test ever imports src.
 */
const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf-8"),
) as { version: string };

export default defineConfig({
  define: {
    __VIBEFLOW_CLI_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    include: ["tests/e2e/contract-*.generated.test.ts"],
    setupFiles: [
      "./tests/setup/disable-telemetry.ts",
      // Hermetic HOME so global settings never leak into temp stores.
      "./tests/e2e/setup/hermetic-home.ts",
      "./tests/setup/disable-agent-identity.ts",
    ],
    reporters: ["default", "./tests/helpers/flaky-bucket.ts"],
    // Spawn-heavy cases run longer than in-process tests; keep a ceiling that
    // still fails fast on a real hang while tolerating a busy host.
    testTimeout: 45_000,
    hookTimeout: 45_000,
    pool: "forks",
    poolOptions: {
      forks: {
        minForks: 1,
        maxForks: 2,
      },
    },
  },
});
