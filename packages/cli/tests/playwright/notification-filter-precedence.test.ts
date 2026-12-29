/**
 * Notification filter precedence — feature agents-team.notification-filter-precedence.
 *
 * Drives the real follower CLI against a real served board, with a filter at
 * every rung that matters here:
 *   - the board's row (`settings.notify.filter`, read as `notificationFilter`);
 *   - the project file `.vibeflow/notifications-filter.json`;
 *   - a `--filter-*` flag on top of both.
 *
 * The file beats the board on the dimension both name, the board still
 * supplies a dimension the file is silent about, the flag wins the dimension
 * it names, and clearing the board's row keeps the file applied (an empty board
 * answer never becomes "no filter at all"). Delivery + the follower's reported
 * preview are both asserted, so "reported" and "actually sent" cannot diverge.
 *
 * Hermetic: scratch project + temp HOME, ephemeral board port, spawned
 * followers through isolatedCliEnv and SIGINT-stopped on the way out.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { addAgent, findAgentByName } from "../../src/core/agents/registry.js";
import { createTask } from "../../src/core/tasks.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { CLI_ENTRY, isolatedCliEnv, spawnCliIsolated } from "../e2e/spawn-isolated.js";

interface Follower {
  stdout: () => string;
  stderr: () => string;
  stop: () => Promise<void>;
}

describe("notification filter precedence", () => {
  let tempDir: string;
  let cliHome: string;
  let instance: BootedBoard;
  let taskId: string;
  let adaId: string;
  const savedEvents = process.env.VIBEFLOW_EVENTS;
  const followers: Follower[] = [];
  const homes = new Set<string>();

  const base = (): string => `http://localhost:${instance.port}`;

  async function until<T>(
    read: () => T | Promise<T>,
    predicate: (value: T) => boolean,
    label: string,
    timeoutMs = 15_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let last = await read();
    while (!predicate(last)) {
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${label}; last: ${JSON.stringify(last)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      last = await read();
    }
    return last;
  }

  const newHome = (label: string): string => {
    const dir = join(cliHome, label);
    mkdirSync(dir, { recursive: true });
    homes.add(dir);
    return dir;
  };

  const spawnFollower = (args: string[], home: string): Follower => {
    const child: ChildProcess = spawn(
      process.execPath,
      [CLI_ENTRY, "notifications", "--follow", "--local", "--json", ...args],
      {
        cwd: tempDir,
        env: isolatedCliEnv({
          home,
          cwd: tempDir,
          env: { VIBEFLOW_EVENTS: "1", VIBEFLOW_ACTOR: "Ada" },
        }),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const stop = async (): Promise<void> => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 5000);
        child.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill("SIGINT");
      });
    };
    const entry: Follower = { stdout: () => stdout, stderr: () => stderr, stop };
    followers.push(entry);
    return entry;
  };

  const patchAgent = async (body: Record<string, unknown>): Promise<void> => {
    const res = await fetch(`${base()}/api/v0/agents/${encodeURIComponent(adaId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
  };

  const showFilter = async (home: string) => {
    const run = await spawnCliIsolated(["notifications", "filter", "--show"], {
      cwd: tempDir,
      home,
      env: { VIBEFLOW_ACTOR: "Ada" },
      timeoutMs: 20_000,
    });
    expect(run.code, run.stderr).toBe(0);
    return run.stdout;
  };

  beforeAll(async () => {
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "filter-precedence-pw-"));
    cliHome = mkdtempSync(join(tmpdir(), "filter-precedence-home-"));
    // Orchestrator so the row is woken (notify true) — the wake gate is not
    // what this spec is testing.
    addAgent(tempDir, { name: "Ada", role: "orchestrator" });
    const ada = findAgentByName(tempDir, "Ada");
    if (ada === null) throw new Error("Ada was not seeded");
    adaId = ada.id;
    taskId = createTask(tempDir, {
      title: "Filter target",
      description: "seeded by notification-filter-precedence.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    writeConfig(tempDir, { ...readConfig(tempDir), port: instance.port });

    // Produce one task.update and one task.comment event through REAL routes.
    const patched = await fetch(`${base()}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in-progress" }),
    });
    expect(patched.status).toBe(200);
    const commented = await fetch(`${base()}/api/tasks/${taskId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "the comment event", source: "web" }),
    });
    expect(commented.status).toBe(200);

    // The board rung: a filter naming `type` (which the file will override)
    // and `taskId` (which the file is silent about, so the board supplies it).
    await patchAgent({
      notificationFilter: { type: ["task.comment"], taskId: [taskId] },
    });
    // The project file: different `type`, written the ordinary way.
    writeFileSync(
      join(tempDir, ".vibeflow", "notifications-filter.json"),
      JSON.stringify({ type: ["task.update"] }),
      "utf8",
    );
  }, 60_000);

  afterAll(async () => {
    for (const follower of followers.splice(0)) await follower.stop();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(cliHome, { recursive: true, force: true });
    if (savedEvents === undefined) delete process.env.VIBEFLOW_EVENTS;
    else process.env.VIBEFLOW_EVENTS = savedEvents;
  });

  it("[agents-team.notification-filter-precedence] resolves file > board, flag > both, and keeps the file when the board is cleared", async () => {
    // ── 1. File beats the board on `type`; the board still supplies `taskId`.
    const firstHome = newHome("home-file");
    const first = spawnFollower([], firstHome);
    await until(
      () => first.stderr(),
      (err) => err.includes("filters: type=task.update, taskId="),
      "the follower's reported filter (file over board)",
    );
    const firstErr = first.stderr();
    expect(firstErr).toContain(`taskId=${taskId}`);
    expect(firstErr).not.toContain("type=task.comment");
    await until(
      () => first.stdout(),
      (out) => out.includes('"task.update"'),
      "the task.update event delivered under the file's filter",
    );
    expect(first.stdout()).not.toContain('"task.comment"');
    await until(
      () => first.stderr(),
      (err) => err.includes("2 events in window, 1 delivered, 1 filtered"),
      "the server-side delivery counts",
    );
    const shown = await showFilter(firstHome);
    expect(shown).toContain("type = task.update  (project)");
    expect(shown).toContain(`taskId = ${taskId}  (board)`);
    expect(shown).not.toContain("type = task.comment");
    await first.stop();

    // ── 2. A --filter-type flag wins the dimension it names over both.
    const flagHome = newHome("home-flag");
    const flagged = spawnFollower(["--filter-type", "task.comment"], flagHome);
    await until(
      () => flagged.stderr(),
      (err) => err.includes("filters: type=task.comment, taskId="),
      "the follower's reported filter (flag over file + board)",
    );
    expect(flagged.stderr()).not.toContain("type=task.update");
    await until(
      () => flagged.stdout(),
      (out) => out.includes('"task.comment"'),
      "the task.comment event delivered under the flag",
    );
    expect(flagged.stdout()).not.toContain('"task.update"');
    await until(
      () => flagged.stderr(),
      (err) => err.includes("2 events in window, 1 delivered, 1 filtered"),
      "the server-side delivery counts under the flag",
    );
    await flagged.stop();

    // ── 3. Clear the board row and keep the file: the file still applies.
    await patchAgent({ notificationFilter: null });
    const clearedHome = newHome("home-cleared");
    const cleared = spawnFollower([], clearedHome);
    await until(
      () => cleared.stderr(),
      (err) => err.includes("filters: type=task.update"),
      "the follower's reported filter after clearing the board row",
    );
    expect(cleared.stderr()).toContain("filters: type=task.update ·");
    expect(cleared.stderr()).not.toContain(`taskId=${taskId}`);
    await until(
      () => cleared.stdout(),
      (out) => out.includes('"task.update"'),
      "the task.update event delivered from the file alone",
    );
    expect(cleared.stdout()).not.toContain('"task.comment"');
    const clearedShow = await showFilter(clearedHome);
    expect(clearedShow).toContain("type = task.update  (project)");
    expect(clearedShow).toContain('board (local) for "Ada": no filter — the board said nothing');
    expect(clearedShow).not.toContain("taskId =");
    await cleared.stop();
  }, 60_000);
});
