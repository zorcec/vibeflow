import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/playwright/**/*.test.ts"],
    // The pi-extension test spawns a REAL `pi` process (~450 MB, real model RPC)
    // next to its own Chromium. In the 5-wide pool it starves the other browser
    // files: two kanban tests timed out on description editing and task-ref
    // navigation while it ran, both green in isolation. It gets its own
    // serial lane (vitest.pw.pi.config.ts) and `test:browser` runs both.
    exclude: ["tests/playwright/pi-extension-watching.test.ts"],
    setupFiles: [
      "./tests/setup/disable-telemetry.ts",
      // Hermetic HOME (bug 072d6a8a): in-process boards must not merge the
      // operator's real ~/.vibeflow/settings.json (e.g. panelWidth) into
      // temp projects — it changes board geometry (kanban reflow test).
      // The setup keeps installed Playwright browsers visible (see file).
      "./tests/e2e/setup/hermetic-home.ts",
      "./tests/setup/disable-agent-identity.ts",
    ],
    // Flaky-bucket reporter (child f3b5058e) — reporting only, see vitest.config.ts.
    reporters: ["default", "./tests/helpers/flaky-bucket.ts"],
    testTimeout: 15_000,
    hookTimeout: 30_000,
    // Run test files in parallel — each file uses unique ports so there are no conflicts.
    // Capped at 5 concurrent files: each file boots its own kanban server +
    // headless chromium. MEASURED 2026-11-29 on the 16GB dev box (42 files,
    // 273 tests, /tmp/mem-sample.mjs over the whole run):
    //   4-wide → wall 79.9s, peak RSS 5.96GB
    //   5-wide → wall 62.9s, peak RSS 6.52GB   (this setting, −21% wall)
    // 6+ is deliberately NOT raised: the box is shared with other lanes and
    // the old 8-wide measurement (7.7GB) already thrashed it. Re-measure here
    // if the file count or per-file footprint changes materially.
    pool: "forks",
    poolOptions: { forks: { minForks: 2, maxForks: 5 } },
  },
});
