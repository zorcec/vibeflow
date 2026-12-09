/**
 * pi-extension attach — the socket lifecycle with no network and no waiting:
 * - `hello` is the FIRST frame out, shaped as the board's `parseStreamAgentHello` accepts;
 * - a refused/failed connect never throws into pi: capped backoff, one log per state;
 * - `stop()` is idempotent (safe twice, safe mid-connect) and leaves zero timers —
 *   the per-session leak guard from plan §6.3;
 * - `send()` while not open drops silently and never throws.
 *
 * The clock is injected (a recording double), so backoff delays are asserted
 * exactly instead of slept through; one test drives the DEFAULT timers under
 * `vi.useFakeTimers()` to prove `vi.getTimerCount() === 0` after `stop()`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { parseStreamAgentHello } from "@vibeflow-tools/shared";
import {
  CONNECT_TIMEOUT_MS,
  HEARTBEAT_MS,
  RETRY_BASE_DELAY_MS,
  RETRY_MAX_DELAY_MS,
  createBoardAttach,
  type BoardAttachOptions,
} from "../../src/pi-extension/attach.js";
import type { AdapterSocket } from "../../src/core/agents/stream-adapter.js";

/** EventEmitter double, like `stream-adapter.test.ts`'s FakeSocket. */
class FakeSocket extends EventEmitter implements AdapterSocket {
  sent: Array<Record<string, unknown>> = [];
  closeCount = 0;
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
    this.closeCount += 1;
    this.emit("close");
  }
  /** Test helper: the connection came up. */
  open(): void {
    this.emit("open");
  }
  /** Test helper: a refused connect — ws emits `error`, then `close`. */
  refuse(detail = "connect ECONNREFUSED 127.0.0.1:3700"): void {
    this.emit("error", new Error(detail));
    this.emit("close");
  }
  framesOfType(t: string): number {
    return this.sent.filter((m) => m.t === t).length;
  }
}

const handleId = (handle: NodeJS.Timeout): number =>
  (handle as unknown as { id: number }).id;

/** Recording clock: schedules nothing until the test fires it by hand. */
class ManualTimers {
  readonly timeoutDelays: number[] = [];
  readonly intervalDelays: number[] = [];
  private nextId = 0;
  private readonly live = new Map<number, { fn: () => void; every: boolean }>();

  readonly setTimeout = (fn: () => void, ms: number): NodeJS.Timeout => {
    this.timeoutDelays.push(ms);
    return this.track(fn, false);
  };
  readonly clearTimeout = (handle: NodeJS.Timeout): void => {
    this.live.delete(handleId(handle));
  };
  readonly setInterval = (fn: () => void, ms: number): NodeJS.Timeout => {
    this.intervalDelays.push(ms);
    return this.track(fn, true);
  };
  readonly clearInterval = (handle: NodeJS.Timeout): void => {
    this.live.delete(handleId(handle));
  };

  /** The leak probe: 0 after `stop()`. */
  get liveCount(): number {
    return this.live.size;
  }

  /** Run the oldest pending one-shot (a backoff tick). False when none is due. */
  runNextTimeout(): boolean {
    for (const [id, timer] of this.live) {
      if (timer.every) continue;
      this.live.delete(id);
      timer.fn();
      return true;
    }
    return false;
  }

  /** Fire every interval once (a heartbeat tick). */
  tickIntervals(): void {
    for (const timer of [...this.live.values()]) {
      if (timer.every) timer.fn();
    }
  }

  private track(fn: () => void, every: boolean): NodeJS.Timeout {
    this.nextId += 1;
    this.live.set(this.nextId, { fn, every });
    return { id: this.nextId } as unknown as NodeJS.Timeout;
  }
}

interface Harness {
  attach: ReturnType<typeof createBoardAttach>;
  sockets: FakeSocket[];
  timers: ManualTimers;
  logs: string[];
}

function makeAttach(over: Partial<BoardAttachOptions> = {}): Harness {
  const sockets: FakeSocket[] = [];
  const timers = new ManualTimers();
  const logs: string[] = [];
  const attach = createBoardAttach({
    url: "ws://localhost:1/api/stream/agent",
    token: "tok-1",
    capabilities: ["stream", "input"],
    socketFactory: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    timers,
    log: (line) => {
      logs.push(line);
    },
    ...over,
  });
  return { attach, sockets, timers, logs };
}

const frame = (chatId: string): Record<string, unknown> => ({
  t: "frames",
  chatId,
  frames: [],
});

afterEach(() => {
  vi.useRealTimers();
});

describe("pi-extension attach", () => {
  it("creates no socket and no timer until start(), and start() is idempotent", () => {
    const { attach, sockets, timers } = makeAttach();
    expect(sockets).toHaveLength(0);
    expect(timers.liveCount).toBe(0);
    attach.start();
    attach.start();
    expect(sockets).toHaveLength(1);
    // Exactly ONE timer: the connect timeout. No heartbeat until open, no retry
    // until a failure — and a connect that neither opens nor errors must not
    // hang forever (CONNECT_TIMEOUT_MS).
    expect(timers.liveCount).toBe(1);
    attach.stop();
  });

  it("sends hello FIRST, with the field names the agent socket parses", () => {
    const { attach, sockets } = makeAttach();
    attach.start();
    const [socket] = sockets;
    expect(socket.sent).toHaveLength(0);
    socket.open();
    expect(socket.sent).toHaveLength(1);
    const hello = socket.sent[0]!;
    expect(hello).toEqual({
      t: "hello",
      v: 1,
      token: "tok-1",
      agent: `pi-${process.pid}`,
      harness: "pi-extension",
      pid: process.pid,
      capabilities: ["stream", "input"],
    });
    // No boardId key at all when none was given: a local project's hello is
    // byte-identical to the one this test pinned before boardId existed.
    expect(hello).not.toHaveProperty("boardId");
    // The real contract guard: the board would accept exactly this frame.
    expect(parseStreamAgentHello(hello).ok).toBe(true);
    expect(attach.isOpen()).toBe(true);
    attach.stop();
  });

  it("names the board in hello only when one was given", () => {
    // A multi-board token has no default board: the hosted side takes the
    // name from this frame, so it must be here when the project pins one.
    const { attach, sockets } = makeAttach({ boardId: "o9qu6m9yr2e6ubpriyhxbfak" });
    attach.start();
    const [socket] = sockets;
    socket.open();
    const hello = socket.sent[0]!;
    expect(hello.boardId).toBe("o9qu6m9yr2e6ubpriyhxbfak");
    expect(parseStreamAgentHello(hello).ok).toBe(true);
    attach.stop();
  });

  it("swallows a refused connect and retries with capped backoff, one log per state", () => {
    const { attach, sockets, timers, logs } = makeAttach();
    expect(() => attach.start()).not.toThrow();
    sockets[0]!.refuse();
    expect(attach.isOpen()).toBe(false);

    // Connect-timeout entries share the same clock; only backoff delays are
    // under test here.
    const backoffs = (): number[] => timers.timeoutDelays.filter((d) => d !== CONNECT_TIMEOUT_MS);
    const delays: number[] = [backoffs()[0]!];
    for (let i = 1; i < 7; i += 1) {
      expect(timers.runNextTimeout()).toBe(true);
      expect(sockets).toHaveLength(i + 1);
      sockets[i]!.refuse();
      delays.push(backoffs().at(-1)!);
    }
    expect(delays.slice(0, 5)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000]);
    expect(delays[0]).toBe(RETRY_BASE_DELAY_MS);
    expect(delays.slice(5)).toEqual([RETRY_MAX_DELAY_MS, RETRY_MAX_DELAY_MS]);
    // 7 failed attempts = ONE persistent state = one log line.
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("ECONNREFUSED");

    // Recovery is a state change: it logs, and the backoff resets to base.
    expect(timers.runNextTimeout()).toBe(true);
    sockets[7]!.open();
    expect(attach.isOpen()).toBe(true);
    expect(logs).toHaveLength(2);
    sockets[7]!.refuse();
    expect(backoffs().at(-1)).toBe(RETRY_BASE_DELAY_MS);
    expect(logs).toHaveLength(3);
    attach.stop();
    expect(timers.liveCount).toBe(0);
  });

  it("swallows a socket factory that throws and retries it too", () => {
    const timers = new ManualTimers();
    const logs: string[] = [];
    let calls = 0;
    const socket = new FakeSocket();
    const attach = createBoardAttach({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok-1",
      capabilities: ["stream"],
      timers,
      log: (line) => {
        logs.push(line);
      },
      socketFactory: () => {
        calls += 1;
        if (calls === 1) throw new Error("bad url");
        return socket;
      },
    });
    expect(() => attach.start()).not.toThrow();
    expect(calls).toBe(1);
    expect(logs).toHaveLength(1);
    expect(attach.isOpen()).toBe(false);
    expect(timers.runNextTimeout()).toBe(true);
    expect(calls).toBe(2);
    attach.stop();
    expect(timers.liveCount).toBe(0);
  });

  it("stop() twice is a no-op, is safe mid-connect, and later events are ignored", () => {
    const { attach, sockets, timers } = makeAttach();
    attach.start();
    const [socket] = sockets;
    attach.stop(); // never opened: the handshake is still in flight
    attach.stop();
    expect(socket.closeCount).toBe(1);
    expect(timers.liveCount).toBe(0);
    expect(attach.isOpen()).toBe(false);
    socket.open(); // a late open from the dead socket must not resurrect it
    expect(attach.isOpen()).toBe(false);
    expect(socket.sent).toHaveLength(0);

    // stop() before start() makes start() inert — nothing is ever created.
    const idle = makeAttach();
    idle.attach.stop();
    idle.attach.start();
    expect(idle.sockets).toHaveLength(0);
  });

  it("send() drops silently while not open and never throws, even on bad frames", () => {
    const { attach, sockets } = makeAttach();
    expect(() => attach.send(frame("c1"))).not.toThrow(); // not started
    attach.start();
    expect(() => attach.send(frame("c1"))).not.toThrow(); // connecting, not open
    const [socket] = sockets;
    expect(socket.framesOfType("frames")).toBe(0);
    socket.open();
    attach.send(frame("c1"));
    expect(socket.framesOfType("frames")).toBe(1);
    const circular: Record<string, unknown> = { t: "frames" };
    circular.self = circular;
    expect(() => attach.send(circular)).not.toThrow(); // stringify throws → dropped
    attach.send(frame("c2"));
    expect(socket.framesOfType("frames")).toBe(2); // still healthy after the drop
    attach.stop();
    expect(() => attach.send(frame("c3"))).not.toThrow();
    expect(socket.framesOfType("frames")).toBe(2);
  });

  it("heartbeats every 30 s and clears the interval on stop()", () => {
    const { attach, sockets, timers } = makeAttach();
    attach.start();
    const [socket] = sockets;
    socket.open();
    expect(timers.intervalDelays).toEqual([HEARTBEAT_MS]);
    timers.tickIntervals();
    expect(socket.framesOfType("heartbeat")).toBe(1);
    expect(socket.sent[0]!.t).toBe("hello"); // heartbeat never displaces hello
    attach.stop();
    expect(timers.liveCount).toBe(0);
    timers.tickIntervals(); // nothing left to fire
    expect(socket.framesOfType("heartbeat")).toBe(1);
  });

  it("leaves zero timers on the real clock after stop() (default timers)", () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const attach = createBoardAttach({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok-1",
      capabilities: ["stream"],
      socketFactory: () => socket,
    });
    const before = vi.getTimerCount();
    attach.start();
    expect(vi.getTimerCount()).toBe(before + 1); // the connect timeout only
    socket.open();
    expect(vi.getTimerCount()).toBe(before + 1); // the heartbeat replaced it
    attach.stop();
    expect(vi.getTimerCount()).toBe(before); // cleared — no ghost per session
  });

  it("two sequential instances produce two hellos and two closes, no leftover timers", () => {
    const a = makeAttach();
    a.attach.start();
    a.sockets[0]!.open();
    a.attach.stop();
    const b = makeAttach();
    b.attach.start();
    b.sockets[0]!.open();
    b.attach.stop();
    expect(a.sockets[0]!.framesOfType("hello")).toBe(1);
    expect(b.sockets[0]!.framesOfType("hello")).toBe(1);
    expect(a.sockets[0]!.closeCount).toBe(1);
    expect(b.sockets[0]!.closeCount).toBe(1);
    expect(a.timers.liveCount + b.timers.liveCount).toBe(0);
  });
});

/** Options type is exported from attach.ts — this keeps the import honest. */
export type { BoardAttachOptions };

describe("connect timeout — a black-holed board must not hang the attach", () => {
  it("declares failure when a connect neither opens nor errors", () => {
    const h = makeAttach();
    h.attach.start();
    // The socket stays in CONNECTING: no `open`, no `error`.
    expect(h.sockets).toHaveLength(1);
    expect(h.timers.timeoutDelays).toContain(CONNECT_TIMEOUT_MS);
    // Fire the connect timer (the first pending one-shot is the timeout).
    expect(h.timers.runNextTimeout()).toBe(true);
    expect(h.logs.join("\n")).toContain("connect timeout");
    // And a retry is scheduled with the first backoff step.
    expect(h.timers.timeoutDelays).toContain(RETRY_BASE_DELAY_MS);
  });

  it("does not fire the timeout once the socket opens", () => {
    const h = makeAttach();
    h.attach.start();
    h.sockets[0].open();
    // Opening clears the timer, so firing the next pending one-shot must be the
    // heartbeat-free case: nothing pending at all.
    expect(h.timers.runNextTimeout()).toBe(false);
    expect(h.logs.join("\n")).not.toContain("connect timeout");
  });

  it("clears the connect timer on stop, leaving no live timer behind", () => {
    const h = makeAttach();
    h.attach.start();
    h.attach.stop();
    expect(h.timers.liveCount).toBe(0);
  });
});

describe("inbound frames — the only channel a chat can arrive on", () => {
  it("delivers a parsed frame from the board to onMessage", () => {
    const seen: unknown[] = [];
    const socket = new FakeSocket();
    const attach = createBoardAttach({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok-1",
      capabilities: ["stream"],
      socketFactory: () => socket,
      timers: new ManualTimers(),
      onMessage: (frame) => seen.push(frame),
    });
    attach.start();
    socket.open();
    socket.emit("message", JSON.stringify({ t: "open", chatId: "chat_1" }));
    expect(seen).toEqual([{ t: "open", chatId: "chat_1" }]);
  });

  it("drops a malformed frame instead of throwing into the session", () => {
    const seen: unknown[] = [];
    const socket = new FakeSocket();
    const attach = createBoardAttach({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok-1",
      capabilities: ["stream"],
      socketFactory: () => socket,
      timers: new ManualTimers(),
      onMessage: (frame) => seen.push(frame),
    });
    attach.start();
    socket.open();
    expect(() => socket.emit("message", "not json")).not.toThrow();
    expect(seen).toHaveLength(0);
  });

  it("ignores traffic from a socket that is no longer the current one", () => {
    const seen: unknown[] = [];
    const sockets: FakeSocket[] = [];
    const attach = createBoardAttach({
      url: "ws://localhost:1/api/stream/agent",
      token: "tok-1",
      capabilities: ["stream"],
      socketFactory: () => {
        const s = new FakeSocket();
        sockets.push(s);
        return s;
      },
      timers: new ManualTimers(),
      onMessage: (frame) => seen.push(frame),
    });
    attach.start();
    sockets[0]!.open();
    sockets[0]!.refuse();
    // A late frame from the dead socket must not reach the wiring.
    sockets[0]!.emit("message", JSON.stringify({ t: "open", chatId: "ghost" }));
    expect(seen).toHaveLength(0);
  });
});
