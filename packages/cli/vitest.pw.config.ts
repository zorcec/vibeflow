import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";
import os from "node:os";

// Adaptive browser worker sizing (mirrors the private repo's shared
// scripts/lib/test-workers.mjs): never hardcode a pool size. Each browser
// file boots its own kanban server + headless Chromium (~1.3 GB peak), so a
// fixed 4-wide pool both starves a small box and leaves capacity unused on a
// large one.
//
//   workers = min(cpuCount, floor((availableMem - reserve) / perWorkerMem), hardCap)
//
// VIBEFLOW_TEST_WORKERS overrides the CPU/hardCap target but is still clamped
// to the memory budget so an override cannot OOM the box.
const MIB = 1024 * 1024;
const PER_WORKER_MEM_MIB = 1300;
const RESERVE_MEM_MIB = 1024;
const HARD_CAP = 5;

function availableMemoryBytes(): number {
  try {
    const text = readFileSync("/proc/meminfo", "utf8");
    const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(text);
    if (match) return Number(match[1]) * 1024;
  } catch {
    // Non-Linux or unreadable procfs: fall through to the portable estimate.
  }
  return Math.floor(os.totalmem() * 0.75);
}

function browserWorkers(): number {
  const cpus =
    typeof os.availableParallelism === "function"
      ? Math.floor(os.availableParallelism())
      : os.cpus().length;
  const memoryBound = Math.max(
    1,
    Math.floor(
      Math.max(0, availableMemoryBytes() - RESERVE_MEM_MIB * MIB) /
        (PER_WORKER_MEM_MIB * MIB),
    ),
  );
  const raw = process.env.VIBEFLOW_TEST_WORKERS?.trim();
  const override = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(override) && override > 0) {
    return Math.max(1, Math.min(override, memoryBound));
  }
  return Math.max(1, Math.min(cpus, memoryBound, HARD_CAP));
}

const maxForks = browserWorkers();

export default defineConfig({
  test: {
    include: ["tests/playwright/**/*.test.ts"],
    setupFiles: [
      "./tests/setup/disable-telemetry.ts",
      // Hermetic HOME (bug 072d6a8a): in-process boards must not merge the
      // operator's real ~/.vibeflow/settings.json (e.g. panelWidth) into
      // temp projects — it changes board geometry (kanban reflow test).
      // The setup keeps installed Playwright browsers visible (see file).
      "./tests/e2e/setup/hermetic-home.ts",
      "./tests/setup/disable-agent-identity.ts",
    ],
    // Flaky-bucket reporter (child f3b5058e) — reporting only.
    reporters: ["default", "./tests/helpers/flaky-bucket.ts"],
    testTimeout: 15_000,
    hookTimeout: 30_000,
    // Run test files in parallel — each file uses unique ports so there are no conflicts.
    // Worker count is adaptive (CPU + available memory, capped at HARD_CAP) and
    // obeys VIBEFLOW_TEST_WORKERS; never a fixed pool.
    pool: "forks",
    poolOptions: { forks: { minForks: 1, maxForks } },
  },
});
