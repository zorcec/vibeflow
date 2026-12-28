import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";

// Mirror tsup.cli.config.ts: the e2e harness boots the MCP server
// in-process from src/, so src/version.ts needs the same build-time
// define the shipped bundle gets — otherwise serverInfo.version would
// advertise the "0.0.0" raw-TS fallback.
const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf-8"),
) as { version: string };

export default defineConfig({
  define: {
    __VIBEFLOW_CLI_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    include: ["tests/e2e/**/*.test.ts"],
    // The pi-extension files spawn REAL `pi` processes (~450 MB each) and a
    // board each — in the shared fork pool they starve the other files (the
    // start_kanban bind timed out while they ran, green alone). They get a
    // serial lane: vitest.e2e.pi.config.ts, run by `test:e2e` after this pool.
    exclude: [
      "tests/e2e/pi-extension-e2e.test.ts",
      "tests/e2e/pi-extension-stream-e2e.test.ts",
      "tests/e2e/pi-api-drift.test.ts",
      // Generated contract specs spawn real CLI/MCP processes and run in their
      // own low-concurrency lane (vitest.contract.config.ts) — keeping them
      // out of this 8-fork pool prevents spawn starvation of either suite.
      "tests/e2e/contract-*.generated.test.ts",
    ],
    setupFiles: [
      "./tests/setup/disable-telemetry.ts",
      // Hermetic HOME (bug 072d6a8a): in-process servers must not merge the
      // operator's real ~/.vibeflow/settings.json into temp task stores.
      "./tests/e2e/setup/hermetic-home.ts",
      "./tests/setup/disable-agent-identity.ts",
    ],
    // Flaky-bucket reporter (child f3b5058e) — reporting only.
    reporters: ["default", "./tests/helpers/flaky-bucket.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000, // match testTimeout — server-boot hooks flake under fork-pool load
    pool: "forks",
    poolOptions: {
      forks: {
        minForks: 4,
        maxForks: 8,
      },
    },
  },
});
