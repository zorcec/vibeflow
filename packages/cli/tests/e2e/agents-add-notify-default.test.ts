/**
 * ONE by-role rule for a new agent's wake setting (ticket d4ma9souslh44k6c7dy6wqh8).
 *
 * The rule is a property of the ROLE, not of the surface that created the row:
 * a WORKER is created MUTED, the ORCHESTRATOR is created WOKEN. The local
 * writer used to apply a flat `DEFAULT_AGENT_NOTIFY = true` to every role while
 * the hosted route answered `input.notify ?? role === "orchestrator"`, so the
 * same act produced two different rows and nothing failed loudly — a muted
 * agent is still listed and readable, it is just not woken.
 *
 * These assertions run the REAL CLI (`dist`), because the divergence lived in
 * the wiring between the flag and the writer, not in either alone. The hosted
 * side of the same rule is the epic smoke's assertion 1b (`POST /api/v0/agents`
 * with `role: "worker"` → `notify: false`).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seedGitUser, spawnCli } from "./mcp-helpers.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function freshProject(): { dir: string; home: string } {
  const dir = mkdtempSync(join(tmpdir(), "agents-notify-e2e-"));
  const home = mkdtempSync(join(tmpdir(), "agents-notify-home-"));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });
  seedGitUser(dir);
  return { dir, home };
}

/** The row as it landed on disk — never the CLI's summary of it. */
function storedNotify(dir: string, name: string): boolean | undefined {
  const doc = JSON.parse(readFileSync(join(dir, ".vibeflow", "agents.json"), "utf8")) as {
    agents: Array<{ name: string; role: string; notify: boolean }>;
  };
  return doc.agents.find((a) => a.name === name)?.notify;
}

describe("agents add — the notify default is BY ROLE", () => {
  it("a new WORKER is muted, the same answer the hosted board gives", async () => {
    const { dir, home } = freshProject();
    const res = await spawnCli(["agents", "add", "--name", "Ada", "--json"], { cwd: dir, home });
    expect(res.code).toBe(0);
    const row = JSON.parse(res.stdout) as { role: string; notify: boolean };
    expect(row.role).toBe("worker");
    expect(row.notify).toBe(false);
    expect(storedNotify(dir, "Ada")).toBe(false);
  });

  it("a new ORCHESTRATOR is woken", async () => {
    const { dir, home } = freshProject();
    const res = await spawnCli(
      ["agents", "add", "--name", "Lead", "--role", "orchestrator", "--json"],
      { cwd: dir, home },
    );
    expect(res.code).toBe(0);
    expect((JSON.parse(res.stdout) as { notify: boolean }).notify).toBe(true);
    expect(storedNotify(dir, "Lead")).toBe(true);
  });

  it("an explicit --notify always wins, in both directions", async () => {
    const { dir, home } = freshProject();
    const on = await spawnCli(
      ["agents", "add", "--name", "Woken", "--notify", "on", "--json"],
      { cwd: dir, home },
    );
    expect(on.code).toBe(0);
    expect(storedNotify(dir, "Woken")).toBe(true);

    const off = await spawnCli(
      ["agents", "add", "--name", "Quiet", "--role", "orchestrator", "--notify", "off", "--json"],
      { cwd: dir, home },
    );
    expect(off.code).toBe(0);
    expect(storedNotify(dir, "Quiet")).toBe(false);
  });

  it("--help does not advertise a flat '(default on)' that a worker would contradict", async () => {
    const { dir, home } = freshProject();
    const res = await spawnCli(["agents", "add", "--help"], { cwd: dir, home });
    expect(res.code).toBe(0);
    // Commander wraps at the terminal width, so compare on collapsed whitespace.
    const help = res.stdout.replace(/\s+/g, " ");
    expect(help).toContain("default: off for a worker, on for an orchestrator");
    expect(help).not.toContain("(default on)");
  });
});
