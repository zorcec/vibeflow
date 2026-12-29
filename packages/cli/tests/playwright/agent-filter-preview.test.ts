/**
 * #5c — the follower's honest filter preview at a real served board (coverage
 * ticket x2ljcgn4envn6tu74jaux56o; surface ticket za93ov003x6rbqv2xy9detoo).
 *
 * Mock #5c has NO browser surface: the preview is the FOLLOWER CLI's own
 * startup line on stderr (`filters: … · N events in window, M delivered,
 * K filtered`), so this spec deliberately runs without chromium — but the
 * board is the real served local board and every event is written through the
 * real routes, exactly like its browser-bearing siblings.
 *
 * What it pins end to end:
 *   - the `.vibeflow/notifications-filter.json` CONFIG FILE (this spec's
 *     path; the flag path `--filter-*` is pinned in
 *     tests/e2e/notifications-agent-surfaces.test.ts) narrows the follower's
 *     DELIVERY to `type=task.comment` — the dropped event never reaches
 *     stdout;
 *   - the preview's three numbers come from the SERVER's own read: window,
 *     delivered and filtered match a route read with the same dimensions
 *     (`count + filteredCount === window`), never a client tally;
 *   - SIGINT unregisters the follower — no ghost row left for the next run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootBoard, type BootedBoard } from "./boot.js";
import { createTask, ensureTaskDirs } from "../../src/core/tasks.js";
import { writeConfig } from "../../src/core/config.js";
import { CLI_ENTRY, isolatedCliEnv } from "../e2e/spawn-isolated.js";
import type { SubscriberSnapshot } from "../../src/core/subscribers.js";
import type { NotificationReadResult } from "../../src/core/notifications.js";

let PORT = 0;
let BASE = "";
const SUBSCRIBERS_PATH = "/api/notifications/subscribers";

describe("#5c follower filter preview", () => {
  let tempDir: string;
  let instance: BootedBoard;
  let child: ChildProcess | null = null;

  beforeAll(async () => {
    // The suite setup pins VIBEFLOW_EVENTS=0; this spec's route writes must
    // actually append to the feed the follower reads.
    process.env.VIBEFLOW_EVENTS = "1";
    tempDir = mkdtempSync(join(tmpdir(), "filter-preview-pw-"));
    ensureTaskDirs(tempDir);
    instance = await bootBoard(undefined, { open: false, projectDir: tempDir });
    PORT = instance.port;
    BASE = `http://localhost:${PORT}`;
  }, 60_000);

  afterAll(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    child = null;
    await instance?.close();
    delete process.env.VIBEFLOW_EVENTS;
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function readFeed(query: Record<string, string>): Promise<
    NotificationReadResult & { notifications: { id: string; type: string }[] }
  > {
    const params = new URLSearchParams(query);
    const res = await fetch(`${BASE}/api/notifications?${params.toString()}`);
    expect(res.status).toBe(200);
    return (await res.json()) as NotificationReadResult & {
      notifications: { id: string; type: string }[];
    };
  }

  async function until<T>(
    read: () => Promise<T>,
    predicate: (value: T) => boolean,
    label: string,
    timeoutMs = 20_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let last = await read();
    while (!predicate(last)) {
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${label}; last: ${JSON.stringify(last)}`);
      }
      await new Promise((r) => setTimeout(r, 100));
      last = await read();
    }
    return last;
  }

  it("[agents-team.agent-notification-filter] the config file narrows delivery and the preview reports the server's own counts", async () => {
    const taskId = createTask(tempDir, {
      title: "Filter preview target",
      description: "seeded by agent-filter-preview.test.ts",
      selector: "/",
      type: "Task",
      status: "todo",
    }).id;

    // Mixed production through REAL routes: one event the filter drops
    // (task.update), one it lets through (task.comment). Fresh board, so the
    // window is exactly these two.
    const patched = await fetch(`${BASE}/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in-progress" }),
    });
    expect(patched.status).toBe(200);
    const commented = await fetch(`${BASE}/api/tasks/${taskId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "the surviving event", source: "web" }),
    });
    expect(commented.status).toBe(200);

    // The CONFIG FILE surface (mock #5c): strict schema, dimension arrays.
    writeFileSync(
      join(tempDir, ".vibeflow", "notifications-filter.json"),
      JSON.stringify({ type: ["task.comment"] }),
      "utf8",
    );

    // Server truth: delivered + filtered === window, with nothing silent.
    const all = await readFeed({ limit: "500" });
    expect(all.notifications.map((event) => event.type).sort()).toEqual([
      "task.comment",
      "task.update",
    ]);
    const scoped = await readFeed({ limit: "500", type: "task.comment" });
    expect(scoped.count + scoped.filteredCount).toBe(all.count);
    expect(scoped.count).toBe(1);
    expect(scoped.filteredCount).toBe(1);
    const surviving = scoped.notifications[0]!;
    const dropped = all.notifications.find(
      (event) => event.type !== "task.comment",
    )!;

    // The board publishes its bound port; pin it anyway (serve -p parity).
    writeConfig(tempDir, { port: PORT });

    const follower = spawn(
      process.execPath,
      [CLI_ENTRY, "notifications", "--follow", "--local", "--json"],
      {
        cwd: tempDir,
        env: isolatedCliEnv({
          home: mkdtempSync(join(tmpdir(), "filter-preview-home-")),
          cwd: tempDir,
          env: { VIBEFLOW_EVENTS: "1", VIBEFLOW_ACTOR: "e2e-cfg-pi" },
        }),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child = follower;
    let stdout = "";
    let stderr = "";
    follower.stdout!.setEncoding("utf8");
    follower.stderr!.setEncoding("utf8");
    follower.stdout!.on("data", (chunk: string) => (stdout += chunk));
    follower.stderr!.on("data", (chunk: string) => (stderr += chunk));

    try {
      // Registered through the REAL route — the follower's own POST.
      const live = await until(
        async () => {
          const res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`);
          return (await res.json()) as SubscriberSnapshot;
        },
        (snapshot) => snapshot.total === 1,
        "the follower to register",
      );
      expect(live.subscribers).toHaveLength(1);

      // DELIVERY: only the surviving event reaches stdout, by event id.
      await until(
        async () => ({ stdout }),
        (state) => state.stdout.includes(surviving.id),
        "the filtered event to be delivered",
      );
      expect(stdout).not.toContain(dropped.id);

      // PREVIEW: the three numbers are the server's read, byte for byte.
      const expected = `${all.count} events in window, ${scoped.count} delivered, ${scoped.filteredCount} filtered`;
      await until(
        async () => ({ stderr }),
        (state) => state.stderr.includes(expected),
        "the honest preview line",
      );
      expect(stderr).toContain(`filters: type=task.comment · ${expected}`);

      // SIGINT unregisters before exit — no ghost row poisons the next run.
      const exited = new Promise<number | null>((resolve) =>
        follower.once("close", (code) => resolve(code)),
      );
      follower.kill("SIGINT");
      expect(await exited).toBe(0);
      const after = await until(
        async () => {
          const res = await fetch(`${BASE}${SUBSCRIBERS_PATH}`);
          return (await res.json()) as SubscriberSnapshot;
        },
        (snapshot) => snapshot.total === 0,
        "the follower to unregister on SIGINT",
      );
      expect(after.subscribers).toEqual([]);
    } finally {
      if (follower.exitCode === null && follower.signalCode === null) {
        follower.kill("SIGKILL");
      }
      // Belt/braces: an explicit DELETE is idempotent if SIGINT already went.
      await fetch(`${BASE}${SUBSCRIBERS_PATH}`, { method: "DELETE" }).catch(
        () => undefined,
      );
    }
  }, 60_000);
});
