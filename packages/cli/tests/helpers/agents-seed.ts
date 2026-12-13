/**
 * Seed agent rows WITHOUT going through the create path (ticket qns74pma).
 *
 * WHY: the local registry caps the team at one orchestrator + one worker, and it
 * refuses a NEW addition only. A board that already holds more than two rows —
 * created before the cap, or restored from a backup — keeps every row. That is
 * the GRANDFATHERED state, and it is not reachable through `addAgent` any more,
 * so a test that needs such a board writes the file the way a pre-cap board's
 * file looks on disk.
 *
 * This is a TEST fixture, deliberately not a product export: nothing in `src/`
 * may write rows around the cap.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentsPath } from "../../src/core/agents/registry";
import { PROTO_DIR } from "../../src/core/types";

export interface SeededAgent {
  name: string;
  role?: "orchestrator" | "worker";
  notify?: boolean;
}

/** Append one row to `.vibeflow/agents.json`, bypassing every create rule. */
export function seedAgentRow(projectDir: string, seed: SeededAgent): void {
  const path = agentsPath(projectDir);
  const existing = existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as { agents: unknown[] } & Record<string, unknown>)
    : ({ version: 1, agents: [] } as { version: number; agents: unknown[] });
  const at = "2026-01-01T00:00:00.000Z";
  const role = seed.role ?? "worker";
  existing.agents.push({
    id: `seeded-${seed.name.toLowerCase()}`,
    name: seed.name,
    role,
    harness: "pi",
    harnessVersion: null,
    notify: seed.notify ?? role === "orchestrator",
    settings: {},
    createdAt: at,
    updatedAt: at,
  });
  mkdirSync(join(projectDir, PROTO_DIR), { recursive: true });
  writeFileSync(path, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
}

/** Replace the registry with exactly these rows. */
export function seedAgentRows(projectDir: string, seeds: SeededAgent[]): void {
  const path = agentsPath(projectDir);
  mkdirSync(join(projectDir, PROTO_DIR), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ version: 1, agents: [] }, null, 2)}\n`, "utf8");
  for (const seed of seeds) seedAgentRow(projectDir, seed);
}
