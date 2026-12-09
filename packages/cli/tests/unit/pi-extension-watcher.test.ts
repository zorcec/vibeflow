/**
 * The extension's Watching row (child F): without it the agent is streamable but
 * invisible in the popover — found by reading a real board's roster next to a
 * live `attach open` and getting `{"total":0}`.
 */
import { describe, expect, it, vi } from "vitest";
import {
  WATCH_REFRESH_MS,
  apiBaseFromSocketUrl,
  startBoardWatcher,
} from "../../src/pi-extension/watcher.js";

const fakeTimers = () => {
  const handlers: Array<() => void> = [];
  let cleared = 0;
  return {
    cleared: () => cleared,
    tick: () => handlers.forEach((handler) => handler()),
    timers: {
      setInterval: (handler: () => void, ms: number) => {
        handlers.push(handler);
        return ms;
      },
      clearInterval: () => {
        cleared += 1;
      },
    },
  };
};

const okResponse = { ok: true } as Response;

describe("apiBaseFromSocketUrl", () => {
  it("turns the local agent socket into the API base", () => {
    expect(apiBaseFromSocketUrl("ws://127.0.0.1:3700/api/stream/agent")).toBe(
      "http://127.0.0.1:3700/api",
    );
  });

  it("keeps the v0 prefix on the hosted board and upgrades the scheme", () => {
    expect(apiBaseFromSocketUrl("wss://app.vibeflow.tools/api/v0/stream/agent")).toBe(
      "https://app.vibeflow.tools/api/v0",
    );
  });
});

describe("startBoardWatcher", () => {
  it("registers immediately with the agent identity the socket used", async () => {
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    startBoardWatcher({
      apiBase: "http://127.0.0.1:3700/api",
      subscriberId: "pi-ext-1",
      agent: "pi-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:3700/api/notifications/subscribers",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown[])[1] && ((fetchImpl.mock.calls[0] as unknown[])[1] as { body: string }).body));
    expect(body).toEqual({ subscriberId: "pi-ext-1", agent: "pi-1" });
  });

  it("sends the board scope on every request when a board is named", async () => {
    // A hosted token with 2+ memberships answers 422 SCOPE_REQUIRED without
    // X-Vibeflow-Scope — no Watching row would ever appear
    // (ticket wf0nutvj6bjo9zlm070i8plx).
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    const watcher = startBoardWatcher({
      apiBase: "https://app.vibeflow.tools/api/v0",
      subscriberId: "pi-ext-1",
      agent: "pi-1",
      boardId: "o9qu6m9yr2e6ubpriyhxbfak",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    await Promise.resolve();
    watcher.stop();
    type Call = [string, { method?: string; headers?: Record<string, string> }];
    const calls = fetchImpl.mock.calls as unknown as Call[];
    const post = calls.find(([, init]) => init?.method === "POST");
    const del = calls.find(([, init]) => init?.method === "DELETE");
    expect(post?.[1].headers?.["X-Vibeflow-Scope"]).toBe("o9qu6m9yr2e6ubpriyhxbfak");
    expect(del?.[1].headers?.["X-Vibeflow-Scope"]).toBe("o9qu6m9yr2e6ubpriyhxbfak");
  });

  it("sends no scope header at all when no board is named", async () => {
    // A local board has no scope concept: its requests stay exactly as they were.
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    const watcher = startBoardWatcher({
      apiBase: "http://127.0.0.1:3700/api",
      subscriberId: "pi-ext-1",
      agent: "pi-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    await Promise.resolve();
    watcher.stop();
    type Call = [string, { method?: string; headers?: Record<string, string> }];
    for (const [, init] of fetchImpl.mock.calls as unknown as Call[]) {
      expect(init?.headers?.["X-Vibeflow-Scope"]).toBeUndefined();
    }
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("sends the bearer token on every request when a token is given (hosted)", async () => {
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    const watcher = startBoardWatcher({
      apiBase: "https://app.vibeflow.tools/api/v0",
      subscriberId: "pi-ext-9",
      agent: "pi-9",
      boardId: "o9qu6m9yr2e6ubpriyhxbfak",
      token: "vbf_pat_secret",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    await Promise.resolve();
    // Without this header hosted answers 401 UNAUTHORIZED on every heartbeat
    // and the row never appears — local-only tests never caught it.
    expect(fetchImpl).toHaveBeenLastCalledWith(
      "https://app.vibeflow.tools/api/v0/notifications/subscribers",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer vbf_pat_secret",
          "X-Vibeflow-Scope": "o9qu6m9yr2e6ubpriyhxbfak",
        }),
      }),
    );
    watcher.stop();
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenLastCalledWith(
      "https://app.vibeflow.tools/api/v0/notifications/subscribers/pi-ext-9",
      expect.objectContaining({
        method: "DELETE",
        headers: expect.objectContaining({
          Authorization: "Bearer vbf_pat_secret",
        }),
      }),
    );
  });

  it("sends no authorization header when no token is given — local stays byte-identical", async () => {
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    const watcher = startBoardWatcher({
      apiBase: "http://127.0.0.1:3700/api",
      subscriberId: "pi-ext-1",
      agent: "pi-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    await Promise.resolve();
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[1].headers).not.toHaveProperty("Authorization");
    watcher.stop();
  });

  it("refreshes on the follower cadence — the board expires stale rows", () => {
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    startBoardWatcher({
      apiBase: "http://127.0.0.1:3700/api",
      subscriberId: "pi-ext-1",
      agent: "pi-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    clock.tick();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("removes the row and stops refreshing on stop, twice without throwing", () => {
    const fetchImpl = vi.fn(async () => okResponse);
    const clock = fakeTimers();
    const watcher = startBoardWatcher({
      apiBase: "http://127.0.0.1:3700/api",
      subscriberId: "pi-ext 1",
      agent: "pi-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timers: clock.timers,
    });
    watcher.stop();
    watcher.stop();
    expect(clock.cleared()).toBe(1);
    const calls = fetchImpl.mock.calls as unknown as Array<[string, { method?: string }]>;
    expect(calls.some(([url, init]) => init?.method === "DELETE" && url.includes("pi-ext%201"))).toBe(true);
  });

  it("stays silent when the board refuses or the request throws", async () => {
    const refusing = vi.fn(async () => ({ ok: false }) as Response);
    startBoardWatcher({
      apiBase: "http://127.0.0.1:3700/api",
      subscriberId: "pi-ext-1",
      agent: "pi-1",
      fetchImpl: refusing as unknown as typeof fetch,
      timers: fakeTimers().timers,
    });
    await Promise.resolve();

    const throwing = vi.fn(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(() =>
      startBoardWatcher({
        apiBase: "http://127.0.0.1:3700/api",
        subscriberId: "pi-ext-1",
        agent: "pi-1",
        fetchImpl: throwing as unknown as typeof fetch,
        timers: fakeTimers().timers,
      }),
    ).not.toThrow();
  });

  it("uses a 30 s refresh by default — three missed beats expire the row", () => {
    expect(WATCH_REFRESH_MS).toBe(30_000);
  });
});
