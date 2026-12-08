import { defineConfig } from "vitest/config";

/**
 * The pi-extension browser proof gets its own lane: it spawns a REAL `pi`
 * process beside a Chromium, so it must not share a worker pool with the 40+
 * browser files that expect a quiet machine. Serial by configuration, not by
 * hope — `fileParallelism: false` and one fork.
 */
export default defineConfig({
  test: {
    include: ["tests/playwright/pi-extension-watching.test.ts"],
    setupFiles: [
      "./tests/setup/disable-telemetry.ts",
      "./tests/e2e/setup/hermetic-home.ts",
      "./tests/setup/disable-agent-identity.ts",
    ],
    fileParallelism: false,
    poolOptions: { forks: { singleFork: true } },
    // Real pi boot + a model turn + a browser round trip.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
