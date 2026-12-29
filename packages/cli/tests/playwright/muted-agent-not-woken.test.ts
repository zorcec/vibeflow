/**
 * A muted agent is not woken — feature agents-team.muted-agent-not-woken.
 *
 * The wake gate runs on the real follower CLI against a real served board:
 *   - a muted worker's follower is refused with the NOTIFY_DISABLED sentence
 *     (naming the row and the PATCH that ends the mute) and receives no event;
 *   - an unmuted agent on the same board IS woken by a task event;
 *   - unmuting the worker brings the wake back on the next event.
 *
 * Hermetic: scratch project + temp HOME, ephemeral board port, spawned
 * followers built through isolatedCliEnv and unregistered/stopped on the way out.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask } from "../../src/core/tasks.js";
import { addAgent, findAgentByName } from "../../src/core/agents/registry.js";
import { readConfig, writeConfig } from "../../src/core/config.js";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";

interface Follower {
  child: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  stop: () => Promise<void>;
}

describe("a muted agent is not woken by a task event", () => {
  let tempDir: string;
  let cliHome: string;
  let instance: BootedBoard;
  let taskId: string;
  let adaId: string;
  const savedEvents = process.env.VIBEFLOW_EVENTS;
  const followers: Follower[] = [];

  const base = (): string => `http://localhost:${instance.port}`;

  const spawnFollower = (actor: string, home: string): Follower => {
    const child = spawn(
      process.execPath,
      [CLI_ENTRY, "notifications", "--follow", "--local", "--json"],
      {
        cwd: tempDir,
        env: isolatedCliEnv({
          home,
          cwd: tempDir,
          env: { VIBEFLOW_EVENTS: "1", VIBEFLOW_ACTOR: actor },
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
    const entry: Follower = {
      child,
      stdout: () => stdout,
      stderr: () => stderr,
      stop,
    };
    followers.push(entry);
    return entry;
  };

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

  const patchTask = async (status: string): Promise<void> => {
    const res = await fetch(`${base()}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    expect(res.status).toBe(200);
  };

  const patchAgent = async (id: string, body: Record<string, unknown>): Promise<void> => {
    const res = await fetch(`${base()}/api/v0/agents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "muted-agent-pw-"));
    cliHome = mkdtempSync(join(tmpdir(), "muted-agent-home-"));
    taskId = createTask(tempDir, {
      title: "Event target",
      description: "seeded by muted-agent-not-woken.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;
    // Lead is the orchestrator (created woken); Ada is a worker (created muted).
    addAgent(tempDir, { name: "Lead", role: "orchestrator" });
    addAgent(tempDir, { name: "Ada", role: "worker" });
    const ada = findAgentByName(tempDir, "Ada");
    if (ada === null) throw new Error("Ada was not seeded");
    adaId = ada.id;
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    writeConfig(tempDir, { ...readConfig(tempDir), port: instance.port });
  }, 60_000);

  afterAll(async () => {
    for (const follower of followers.splice(0)) await follower.stop();
    await instance?.close();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(cliHome, { recursive: true, force: true });
    if (savedEvents === undefined) delete process.env.VIBEFLOW_EVENTS;
    else process.env.VIBEFLOW_EVENTS = savedEvents;
  });

  it("[agents-team.muted-agent-not-woken] refuses a muted worker's feed read, wakes the unmuted agent, and resumes after unmute", async () => {
    // 1. Unmuted Lead: its follower registers and is woken by a task event.
    const leadHome = join(cliHome, "lead");
    mkdirSync(leadHome);
    const lead = spawnFollower("Lead", leadHome);
    await until(
      async () => {
        const res = await fetch(`${base()}/api/notifications/subscribers`);
        return (await res.json()) as { total: number };
      },
      (snapshot) => snapshot.total >= 1,
      "the unmuted follower to register",
    );
    const updateCount = (text: string): number => text.split('"task.update"').length - 1;
    await patchTask("in-progress");
    await until(
      () => lead.stdout(),
      (out) => updateCount(out) >= 1,
      "the unmuted follower to receive the task event",
    );

    // 2. Muted Ada: refused as notify-disabled and receives nothing.
    const adaHome = join(cliHome, "muted-ada");
    mkdirSync(adaHome);
    const muted = spawnFollower("Ada", adaHome);
    await until(
      () => muted.stderr(),
      (err) =>
        err.includes('Agent "Ada" is registered with notify=false') &&
        err.includes("does not wake it"),
      "the muted follower's NOTIFY_DISABLED refusal",
    );
    await patchTask("review");
    await until(
      () => lead.stdout(),
      (out) => updateCount(out) >= 2,
      "the unmuted follower to receive the second task event",
    );
    // The muted follower never read the feed (its refusal came before any read).
    expect(muted.stdout()).toBe("");
    await muted.stop();

    // 3. Unmute Ada and start a fresh follower: the wake is back on the next event.
    await patchAgent(adaId, { notify: true });
    const awakeHome = join(cliHome, "awake-ada");
    mkdirSync(awakeHome);
    const awake = spawnFollower("Ada", awakeHome);
    await until(
      () => awake.stdout(),
      (out) => out.includes('"task.create"') || out.includes('"task.update"'),
      "the unmuted follower to read the feed",
    );
    expect(awake.stderr()).not.toContain("notify=false");
    const baseline = updateCount(awake.stdout());
    await patchTask("backlog");
    await until(
      () => awake.stdout(),
      (out) => updateCount(out) > baseline,
      "the unmuted follower to be woken by the next event",
    );
    expect(awake.stderr()).not.toContain("notify=false");
  }, 60_000);
});
