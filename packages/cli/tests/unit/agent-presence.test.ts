/**
 * Presence: "is this agent streaming right now?" (ticket ys2l3vqv).
 *
 * THE BUG THIS PINS: `agents remove` answered that question from
 * `getStreamStore()`, which only the BOARD process ever populates — so in a CLI
 * process the live set was always empty, the "stop it first" refusal was
 * unreachable, and a streaming agent was deleted silently. The same wrong
 * question was answered in four places, each its own copy.
 *
 * What must stay true:
 *  1. the board process answers first-hand, and does NOT ask itself over
 *     loopback (a second round trip would be a second notion of live);
 *  2. a process that is not the board ASKS the board;
 *  3. everything that is not a readable roster — a refusal, a dead port, a
 *     foreign body — is UNKNOWN, never "nobody is live". That fold is what
 *     authorised the destructive act;
 *  4. `null` (this process is not the board) is not an empty set.
 *
 * The second-PROCESS proof (a real `agents remove` spawned against a real
 * socket) is `tests/e2e/agents-remove-presence.test.ts`; this file is the fast
 * lane over the same decisions.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

/** The board's socket store, as `presence.ts` sees it — null = "not the board". */
let store: { listAgents: () => Array<{ agentId: string; agent: string }> } | null =
  null;
let liveIds = new Set<string>();

vi.mock("../../src/server/stream-socket.js", () => ({
  getStreamStore: () => store,
  isAgentSocketLive: (id: string) => liveIds.has(id),
  getInProcessAgentStatuses: () =>
    store === null
      ? null
      : new Map(
          store.listAgents().map((agent) => [
            agent.agent,
            liveIds.has(agent.agentId) ? "available" : "unavailable",
          ]),
        ),
}));

import {
  PRESENCE_LOCAL_PATH,
  boardOrigin,
  inProcessLiveAgentNames,
  resolveLivePresence,
} from "../../src/core/agents/presence.js";

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vf-presence-"));
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  // A board whose PORT is knowable is the only way to find it (the port
  // `serve` publishes when it binds, ticket xy58j31z).
  writeFileSync(
    join(projectDir, ".vibeflow", "config.json"),
    JSON.stringify({ port: 3719 }, null, 2),
  );
  store = null;
  liveIds = new Set();
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

/** A fake board: a fixed answer, or a thrown transport error. */
function fakeBoard(
  answer: { status: number; body: unknown } | { thrown: string },
): { fetchImpl: (url: string, init: RequestInit) => Promise<Response>; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetchImpl: async (url: string) => {
      calls.push(url);
      if ("thrown" in answer) throw new Error(answer.thrown);
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { "Content-Type": "application/json" },
      });
    },
  };
}

describe("the board process answers first-hand", () => {
  it("`null` is 'I am not the board', not 'nobody is live'", () => {
    expect(inProcessLiveAgentNames()).toBeNull();
  });

  it("reads the live set from the socket store and asks nobody", async () => {
    store = {
      listAgents: () => [
        { agentId: "a1", agent: "W1" },
        { agentId: "a2", agent: "W2" },
      ],
    };
    liveIds = new Set(["a2"]);
    const board = fakeBoard({ status: 200, body: { agents: [] } });

    const presence = await resolveLivePresence(projectDir, {
      fetchImpl: board.fetchImpl,
    });

    expect(presence.ok).toBe(true);
    if (!presence.ok) return;
    // A registration without a socket is NOT live (the row outlives its socket).
    expect([...presence.live]).toEqual(["W2"]);
    expect(presence.statuses.get("W2")).toBe("available");
    expect(presence.statuses.get("W1")).toBe("unavailable");
    expect(presence.source).toBe("socket-store");
    expect(board.calls).toEqual([]);
  });
});

describe("a process that is not the board asks the board", () => {
  it("answers live:true from the board's own roster", async () => {
    const board = fakeBoard({
      status: 200,
      body: {
        agents: [
          { name: "W1", live: true },
          { name: "W2", live: false },
        ],
      },
    });

    const presence = await resolveLivePresence(projectDir, {
      fetchImpl: board.fetchImpl,
    });

    expect(presence.ok).toBe(true);
    if (!presence.ok) return;
    expect([...presence.live]).toEqual(["W1"]);
    expect(presence.statuses.get("W1")).toBe("available");
    expect(presence.statuses.get("W2")).toBe("unavailable");
    expect(presence.source).toBe("board");
    // The SAME route the Team panel calls — presence is not re-derived here.
    expect(board.calls).toEqual([`http://localhost:3719${PRESENCE_LOCAL_PATH}`]);
  });

  it("a board that says nobody is live is an ANSWER, not an unknown", async () => {
    const board = fakeBoard({
      status: 200,
      body: { agents: [{ name: "W1", live: false }] },
    });

    const presence = await resolveLivePresence(projectDir, {
      fetchImpl: board.fetchImpl,
    });

    expect(presence.ok).toBe(true);
    if (!presence.ok) return;
    expect(presence.live.size).toBe(0);
  });
});

describe("'I cannot tell' is never 'not streaming'", () => {
  const cases: Array<[string, Parameters<typeof fakeBoard>[0]]> = [
    ["the board is not running", { thrown: "fetch failed ECONNREFUSED" }],
    ["the board answered non-2xx", { status: 503, body: { error: "down" } }],
    ["the body is not a roster", { status: 200, body: { ok: true } }],
    [
      "a row carries no `live`",
      { status: 200, body: { agents: [{ name: "W1" }] } },
    ],
  ];

  for (const [label, answer] of cases) {
    it(`${label} → UNKNOWN, and the refusal names the origin and both ways out`, async () => {
      const board = fakeBoard(answer);
      const presence = await resolveLivePresence(projectDir, {
        fetchImpl: board.fetchImpl,
      });

      expect(presence.ok).toBe(false);
      if (presence.ok) return;
      expect(presence.code).toBe("AGENT_PRESENCE_UNKNOWN");
      expect(presence.origin).toBe(boardOrigin(projectDir));
      expect(presence.message).toContain("http://localhost:3719");
      // Naming a way out is the whole value of the refusal: start the board, or
      // force the removal knowing it can delete a live agent.
      expect(presence.suggestion).toContain("vibeflow serve");
      expect(presence.suggestion).toContain("--force");
    });
  }

  it("a hung board is bounded by the timeout, not by the caller's patience", async () => {
    let seenSignal: AbortSignal | undefined;
    const presence = await resolveLivePresence(projectDir, {
      timeoutMs: 25,
      fetchImpl: (_url, init) => {
        seenSignal = init.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          seenSignal?.addEventListener("abort", () =>
            reject(new Error("The operation was aborted")),
          );
        });
      },
    });

    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(presence.ok).toBe(false);
  });
});
