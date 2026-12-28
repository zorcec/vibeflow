import { defineConfig } from "vitest/config";

// tests/integration/ drives several src modules through one flow
// (annotate → baseline → auth → verify → evidence) inside a temp
// project dir. Run it with `test:integration`.
export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    // Hermetic HOME (ticket cc18a82d) — globalSetup, NOT setupFiles: see
    // tests/setup/global-hermetic-home.ts. The integration flow reaches the
    // mode resolver.
    globalSetup: ["./tests/setup/global-hermetic-home.ts"],
    setupFiles: ["./tests/setup/disable-telemetry.ts", "./tests/setup/disable-agent-identity.ts"],
    // Flaky-bucket reporter (child f3b5058e) — reporting only.
    reporters: ["default", "./tests/helpers/flaky-bucket.ts"],
    pool: "threads",
    poolOptions: { threads: { maxThreads: 8, minThreads: 2 } },
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
