/**
 * `agents remove` must not be able to delete a LIVE agent (ticket ys2l3vqv).
 *
 * The bug: the command asked `getStreamStore()` whether the target was
 * streaming, and that store is only ever populated inside `createStreamSockets`
 * — i.e. inside the board process. A CLI invocation therefore always saw zero
 * live sockets, so the "stop it first" refusal was dead code in production and a
 * streaming agent was removed without a word while its harness kept streaming
 * into a row that no longer existed (the hosted surface answers 409
 * AGENT_STREAMING for the same act). Presence is now asked of whoever knows: the
 * board process first-hand, otherwise the board itself over its own v0 roster.
 *
 * WHY THIS FILE SPAWNS: the whole defect lived in the boundary between two
 * processes. A test that imports `presence.ts` and builds a store in-process
 * proves the plumbing, not the fix — so every case here runs the BUILT CLI as a
 * CHILD process (no socket store can exist in it) against a real HTTP board on
 * a real port, and reads the registry back to prove whether the row survived.
 *
 * Runs against `dist/index.js`, so build first:
 *   pnpm --filter @vibeflow-tools/cli run build
 */
import { afterEach, beforeAll, afterAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { bootOnFreePort } from "../ports.js";
import { spawnCliIsolated } from "./spawn-isolated.js";

const cleanups: Array<() => void> = [];
let home: string;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "agents-remove-presence-home-"));
});

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

afterEach(async () => {
  for (const fn of cleanups.splice(0)) fn();
});

interface Board {
  port: number;
  /** What the roster route says `live` is, per agent name. */
  setLive: (live: Record<string, boolean>) => void;
  /** How many roster reads landed — a refusal must be BASED on one. */
  reads: () => number;
  stop: () => Promise<void>;
}

/** A real board on a real port: only `GET /api/v0/agents` matters here. */
async function startBoard(): Promise<Board> {
  let live: Record<string, boolean> = {};
  let reads = 0;
  const { port, value: server } = await bootOnFreePort(async (p) => {
    const srv: Server = createServer((req, res) => {
      if (req.method === "GET" && (req.url ?? "").split("?")[0] === "/api/v0/agents") {
        reads += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            agents: Object.entries(live).map(([name, isLive]) => ({
              name,
              live: isLive,
            })),
          }),
        );
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    });
    await new Promise<void>((r) => srv.listen(p, "127.0.0.1", r));
    return srv;
  });
  cleanups.push(() => {
    server.close();
  });
  return {
    port,
    setLive: (next) => {
      live = next;
    },
    reads: () => reads,
    stop: () =>
      new Promise<void>((r) => {
        server.close(() => r());
      }),
  };
}

/** A board project with ONE agent row (the durable identity `remove` deletes). */
function boardProject(port: number): string {
  const dir = mkdtempSync(join(tmpdir(), "agents-remove-presence-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".vibeflow"), { recursive: true });
  writeFileSync(
    join(dir, ".vibeflow", "config.json"),
    JSON.stringify({ port }, null, 2),
  );
  writeFileSync(
    join(dir, ".vibeflow", "agents.json"),
    JSON.stringify(
      {
        version: 1,
        agents: [
          {
            id: "agent_w1",
            name: "W1",
            role: "worker",
            harness: "pi",
            harnessVersion: null,
            notify: false,
            settings: {},
            createdAt: "2026-12-13T00:00:00.000Z",
            updatedAt: "2026-12-13T00:00:00.000Z",
          },
        ],
      },
      null,
      2,
    ),
  );
  return dir;
}

/** The names still in the registry file — what "was it really removed?" means. */
function registryNames(dir: string): string[] {
  const doc = JSON.parse(
    readFileSync(join(dir, ".vibeflow", "agents.json"), "utf8"),
  ) as { agents: Array<{ name: string }> };
  return doc.agents.map((a) => a.name);
}

async function removeAgent(
  dir: string,
  args: string[] = [],
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return spawnCliIsolated(["agents", "remove", "W1", ...args], {
    cwd: dir,
    home,
    timeoutMs: 30_000,
  });
}

describe("agents remove vs a live agent (second process)", () => {
  it("REFUSES a streaming agent and leaves the row in place", async () => {
    const board = await startBoard();
    board.setLive({ W1: true });
    const dir = boardProject(board.port);

    const run = await removeAgent(dir);

    const output = `${run.stdout}${run.stderr}`;
    // It ASKED the board — the read is the fix, not a lucky guess.
    expect(board.reads()).toBeGreaterThan(0);
    expect(output).toContain("is streaming right now");
    expect(output).toContain("stop it first");
    expect(run.code).not.toBe(0);
    // The destructive act did not happen.
    expect(registryNames(dir)).toEqual(["W1"]);
  });

  it("removes the SAME agent once the board reports it idle", async () => {
    const board = await startBoard();
    board.setLive({ W1: true });
    const dir = boardProject(board.port);

    expect((await removeAgent(dir)).code).not.toBe(0);
    expect(registryNames(dir)).toEqual(["W1"]);

    board.setLive({ W1: false });
    const run = await removeAgent(dir);

    expect(`${run.stdout}${run.stderr}`).toContain("Removed W1.");
    expect(run.code).toBe(0);
    expect(registryNames(dir)).toEqual([]);
  });

  it("REFUSES when no board answers — 'I cannot tell' is not 'not streaming'", async () => {
    // A port that was bound and then released: nothing is listening, so the
    // child's connect is refused, exactly like a board that is not running.
    const board = await startBoard();
    const port = board.port;
    await board.stop();
    const dir = boardProject(port);

    const run = await removeAgent(dir);

    const output = `${run.stdout}${run.stderr}`;
    expect(output).toContain("Refused");
    expect(output).toContain(`http://localhost:${port}`);
    expect(output).toContain("vibeflow serve");
    expect(output).toContain("--force");
    expect(run.code).not.toBe(0);
    // The row this command could not vet is still there.
    expect(registryNames(dir)).toEqual(["W1"]);
  });

  it("--force removes without presence, and SAYS it could not check", async () => {
    const board = await startBoard();
    const port = board.port;
    await board.stop();
    const dir = boardProject(port);

    const run = await removeAgent(dir, ["--force", "--json"]);

    expect(run.code).toBe(0);
    const body = JSON.parse(run.stdout.trim()) as {
      removed: string;
      forcedWithoutPresence?: boolean;
    };
    expect(body.removed).toBe("W1");
    // A script must not read "removed" as "it was idle".
    expect(body.forcedWithoutPresence).toBe(true);
    expect(registryNames(dir)).toEqual([]);
  });

  it("--force still refuses a LIVE agent: force is for unknown presence, not for streaming", async () => {
    const board = await startBoard();
    board.setLive({ W1: true });
    const dir = boardProject(board.port);

    const run = await removeAgent(dir, ["--force"]);

    expect(`${run.stdout}${run.stderr}`).toContain("is streaming right now");
    expect(run.code).not.toBe(0);
    expect(registryNames(dir)).toEqual(["W1"]);
  });
});
