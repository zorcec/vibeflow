// @vitest-environment jsdom
/**
 * The live-session READ (ticket o7o4oj8sn3djgfr0j3wavbuq).
 *
 * Pinned here, because each of these is a decision the panel depends on:
 *  - the roster row's `agent` IS the socket's name (the watcher mirrors it), so
 *    the name is what a chat can resolve against;
 *  - `streaming === false` is a registration whose socket is gone — it cannot
 *    open a chat, so it is not a live session; ABSENT is unknown, never "no";
 *  - a closed panel makes NO request (`enabled: false`), and an open one does not
 *    poll — the board's "no traffic while nothing is happening" property holds;
 *  - a failure is silence (no sessions), never an error state on the panel.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useLiveSessions } from "../use-live-sessions";

function response(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as unknown as Response;
}

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    subscriberId: "sub_1",
    user: "local",
    agent: "pi-1479",
    registeredAt: 1,
    lastSeenAt: 2,
    streaming: true,
    ...over,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useLiveSessions", () => {
  it("maps a roster row to the socket's name, harness and pid when reported", async () => {
    const fetchImpl = vi.fn(async () =>
      response({ subscribers: [row({ harness: "pi-extension", pid: 1479 })] }),
    );
    const { result } = renderHook(() =>
      useLiveSessions({ endpoint: "/api/notifications/subscribers", fetchImpl }),
    );
    expect(result.current.sessions).toEqual([]);
    await waitFor(() =>
      expect(result.current.sessions).toEqual([
        { name: "pi-1479", harness: "pi-extension", pid: 1479 },
      ]),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(false);
  });

  it("invents neither harness nor pid when the board reports none", async () => {
    const fetchImpl = vi.fn(async () => response({ subscribers: [row()] }));
    const { result } = renderHook(() =>
      useLiveSessions({ endpoint: "/api/notifications/subscribers", fetchImpl }),
    );
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    expect(result.current.sessions[0]).toEqual({ name: "pi-1479" });
  });

  it("drops a registration whose socket is gone, but keeps an unknown one", async () => {
    const fetchImpl = vi.fn(async () =>
      response({
        subscribers: [
          row({ agent: "pi-dead", streaming: false }),
          row({ agent: "pi-unknown", streaming: undefined }),
        ],
      }),
    );
    const { result } = renderHook(() =>
      useLiveSessions({ endpoint: "/api/notifications/subscribers", fetchImpl }),
    );
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    // ABSENT is not "no": a board that does not report the flag stays clickable.
    expect(result.current.sessions[0]?.name).toBe("pi-unknown");
  });

  it("makes NO request while the panel is closed, and reads once when it opens", async () => {
    const fetchImpl = vi.fn(async () => response({ subscribers: [row()] }));
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useLiveSessions({ endpoint: "/api/notifications/subscribers", enabled, fetchImpl }),
      { initialProps: { enabled: false } },
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.current.sessions).toEqual([]);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not poll: no fetch happens on a timer", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => response({ subscribers: [row()] }));
    renderHook(() =>
      useLiveSessions({ endpoint: "/api/notifications/subscribers", fetchImpl }),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("answers a failure with silence, not an error state", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });
    const { result } = renderHook(() =>
      useLiveSessions({ endpoint: "/api/notifications/subscribers", fetchImpl }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sessions).toEqual([]);
  });
});
