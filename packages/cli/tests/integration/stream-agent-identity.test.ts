/**
 * ONE NAME, ONE LIVE SESSION — the local board (S12.2, ticket `gd138fcr`).
 *
 * The workflow says "two machines claim the same agent name → the second is
 * refused with a named reason". Nothing enforced it: both socket maps are keyed
 * by AGENT ID, so a second registration for a live name silently REPLACED the
 * first — the first machine kept heartbeating into a connection the board had
 * stopped reading, believed it was attached, and every click went to the second.
 * The loser was never told.
 *
 * This file proves the rule the way a human experiences it, over REAL sockets:
 *   - the second registration is REFUSED with `AGENT_ALREADY_LIVE`, and the
 *     refusal names the agent that is live (and from where, when the holder
 *     reported a harness/pid);
 *   - the FIRST socket keeps the row — the click's `open` lands on it, never on
 *     the refused one, and the row's pid is still the winner's;
 *   - the loser cannot steal the row on its way out (nothing is registered and
 *     no field of the live registration is refreshed);
 *   - a name is not locked out for ever: the same connection may re-hello, and
 *     a holder that disconnects frees the name.
 *
 * Removing the refusal makes the first test fail — it is the proof, not the
 * description (see the ticket for both runs).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { serve } from "../../src/server/server.js";
import { getStreamStore } from "../../src/server/stream-socket.js";
import { inProcessLiveAgentNames } from "../../src/core/agents/presence.js";
import { bootOnFreePort } from "../ports.js";

const AGENT_PATH = "/api/stream/agent";

interface Sink {
  socket: WebSocket;
  frames: Array<Record<string, unknown>>;
  /** Resolves with the first (queued or future) frame that matches. */
  next<T>(predicate: (msg: Record<string, unknown>) => T | null, timeoutMs?: number): Promise<T>;
  /** Resolves once the server has closed this socket. */
  closed(): Promise<void>;
  hello(body: Record<string, unknown>): void;
  close(): void;
}

/** Connect and queue from the FIRST tick — the server talks during the handshake. */
function connect(url: string): Promise<Sink> {
  const socket = new WebSocket(url);
  const frames: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (msg: Record<string, unknown>) => unknown;
    resolve: (value: unknown) => void;
    timer: NodeJS.Timeout;
  }> = [];
  let markClosed: () => void = () => {};
  const closed = new Promise<void>((done) => {
    markClosed = done;
  });

  socket.on("message", (raw) => {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    frames.push(body);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i];
      const hit = waiter.predicate(body);
      if (hit === null || hit === undefined) continue;
      clearTimeout(waiter.timer);
      waiters.splice(i, 1);
      waiter.resolve(hit);
    }
  });
  socket.on("close", () => markClosed());

  return new Promise((resolve, reject) => {
    socket.once("open", () =>
      resolve({
        socket,
        frames,
        closed: () => closed,
        hello: (body) => socket.send(JSON.stringify({ t: "hello", v: 1, ...body })),
        close: () => {
          try {
            socket.close();
          } catch {
            /* already gone */
          }
        },
        next<T2>(
          predicate: (msg: Record<string, unknown>) => T2 | null,
          timeoutMs = 5000,
        ): Promise<T2> {
          for (const body of frames) {
            const hit = predicate(body);
            if (hit !== null && hit !== undefined) return Promise.resolve(hit);
          }
          return new Promise<T2>((res, rej) => {
            const timer = setTimeout(() => {
              const index = waiters.findIndex((w) => w.timer === timer);
              if (index !== -1) waiters.splice(index, 1);
              rej(
                new Error(
                  `timed out waiting for a frame; saw ${JSON.stringify(frames)}`,
                ),
              );
            }, timeoutMs);
            waiters.push({
              predicate: predicate as (msg: Record<string, unknown>) => unknown,
              resolve: res as (value: unknown) => void,
              timer,
            });
          });
        },
      }),
    );
    socket.once("error", reject);
  });
}

describe("two machines, one agent name — the local board refuses the second", () => {
  let tempDir: string;
  let base: string;
  let instance: Awaited<ReturnType<typeof serve>>;
  const sockets: Sink[] = [];

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "stream-identity-"));
    // A NEW port per attempt: a bare probe releases before `serve` binds, and a
    // sibling lane can take the gap (ticket o870o58w).
    const booted = await bootOnFreePort((p) =>
      serve(undefined, { port: p, open: false, projectDir: tempDir }),
    );
    base = `http://127.0.0.1:${booted.port}`;
    instance = booted.value;
  });

  afterEach(async () => {
    for (const sink of sockets.splice(0)) sink.close();
    await instance.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function attach(body: Record<string, unknown> = {}): Promise<Sink> {
    const sink = await connect(
      `ws://127.0.0.1:${new URL(base).port}${AGENT_PATH}`,
    );
    sockets.push(sink);
    sink.hello({
      token: "tok-agent",
      agent: "Ada",
      harness: "pi",
      pid: 4242,
      capabilities: ["stream", "input"],
      ...body,
    });
    return sink;
  }

  /** Wait until the board has actually forgotten a socket (its close is async). */
  async function untilNameFree(name: string): Promise<void> {
    const deadline = Date.now() + 5000;
    for (;;) {
      if (!(inProcessLiveAgentNames() ?? new Set<string>()).has(name)) return;
      if (Date.now() > deadline) throw new Error(`${name} never went offline`);
      await new Promise((wait) => setTimeout(wait, 20));
    }
  }

  it("refuses the SECOND registration and the FIRST keeps the session", async () => {
    const first = await attach();
    const registered = await first.next((m) => (m.t === "registered" ? m : null));
    expect(typeof registered.agentId).toBe("string");

    // THE SECOND MACHINE: same name, a different process.
    const second = await attach({ pid: 9999 });

    const refusal = await second.next((m) => (m.t === "error" ? m : null));
    expect(refusal.code).toBe("AGENT_ALREADY_LIVE");
    // It names the agent that is live, and where it is streaming from.
    expect(String(refusal.message)).toContain('"Ada"');
    expect(String(refusal.message)).toContain("pid 4242");
    // REFUSED means detached: the loser's socket is closed, not left hanging.
    await second.closed();

    // THE PROOF THAT THE FIRST STILL OWNS THE NAME: a click reaches IT.
    const opened = await fetch(`${base}/api/stream/agents/Ada/chats`, {
      method: "POST",
    });
    expect(opened.status).toBe(200);
    const open = await first.next((m) => (m.t === "open" ? m : null));
    expect(typeof open.chatId).toBe("string");

    // …and the loser was told nothing but the refusal: no chat was opened for it.
    expect(second.frames.filter((f) => f.t === "open")).toEqual([]);

    // The ROW still belongs to the winner: refusing must not refresh the live
    // registration with the loser's pid (that would be a takeover with a
    // different name).
    const row = getStreamStore()
      ?.listAgents()
      .find((agent) => agent.agent === "Ada");
    expect(row?.pid).toBe(4242);
    // Exactly one live agent, not two.
    expect([...(inProcessLiveAgentNames() ?? new Set<string>())]).toEqual(["Ada"]);
  });

  it("treats a differently-cased name as the SAME agent — names are identifiers", async () => {
    const first = await attach();
    await first.next((m) => (m.t === "registered" ? m : null));

    // The registry's unique index is on `lower(name)`, so `ada` and `Ada` are
    // one identity. A socket guard that compared raw spellings would let a
    // second machine in under a capital letter.
    const second = await attach({ agent: "ada", pid: 1234 });
    const refusal = await second.next((m) => (m.t === "error" ? m : null));
    expect(refusal.code).toBe("AGENT_ALREADY_LIVE");
    await second.closed();
  });

  it("lets the SAME connection say hello again — one socket is one agent", async () => {
    const first = await attach();
    await first.next((m) => (m.t === "registered" ? m : null));

    // A harness that re-announces itself on its own socket is not a second
    // machine; refusing it would break every reconnect-in-place.
    first.hello({ token: "tok-agent", agent: "Ada", harness: "pi", pid: 4242 });
    const again = await first.next((m) => (m.t === "registered" ? m : null));
    expect(typeof again.agentId).toBe("string");
    expect(first.frames.filter((f) => f.t === "error")).toEqual([]);
  });

  it("frees the name when the holder disconnects — a crash is not a life sentence", async () => {
    const first = await attach();
    await first.next((m) => (m.t === "registered" ? m : null));
    first.close();
    await untilNameFree("Ada");

    const replacement = await attach({ pid: 7777 });
    const registered = await replacement.next((m) => (m.t === "registered" ? m : null));
    expect(typeof registered.agentId).toBe("string");
    const row = getStreamStore()
      ?.listAgents()
      .find((agent) => agent.agent === "Ada");
    expect(row?.pid).toBe(7777);
  });

  it("leaves a DIFFERENT name alone — the rule is per agent, not per board", async () => {
    const ada = await attach();
    await ada.next((m) => (m.t === "registered" ? m : null));

    const bo = await attach({ agent: "Bo", pid: 5555 });
    const registered = await bo.next((m) => (m.t === "registered" ? m : null));
    expect(typeof registered.agentId).toBe("string");
    expect([...(inProcessLiveAgentNames() ?? new Set<string>())].sort()).toEqual([
      "Ada",
      "Bo",
    ]);
  });
});
