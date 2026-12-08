import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf-8"),
) as { version: string };

/**
 * The pi-extension lane: every file here starts a REAL `pi` process. Serial by
 * configuration, not by hope — one fork, no file parallelism, and a timeout that
 * fits a model turn plus a board boot. The main e2e pool excludes these files
 * because they starved it (a start_kanban bind timed out at 20 s while they ran
 * and passed alone).
 */
export default defineConfig({
  define: { __VIBEFLOW_CLI_VERSION__: JSON.stringify(pkg.version) },
  test: {
    include: [
      "tests/e2e/pi-extension-e2e.test.ts",
      "tests/e2e/pi-extension-stream-e2e.test.ts",
      "tests/e2e/pi-api-drift.test.ts",
    ],
    setupFiles: [
      "./tests/setup/disable-telemetry.ts",
      "./tests/e2e/setup/hermetic-home.ts",
      "./tests/setup/disable-agent-identity.ts",
    ],
    fileParallelism: false,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
