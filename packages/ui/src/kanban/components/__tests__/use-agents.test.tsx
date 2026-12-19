// @vitest-environment jsdom
/**
 * The Team panel's roster read is GATED on the panel being open
 * (ticket xfa97qigae8um1hkqrmsz9b5 regression; stage-board-idle e2e).
 *
 * The board deliberately runs NO always-on polling loop: the stage idle spec
 * pins an untouched board to ZERO requests over a 30 s window. An unconditional
 * 5 s `setInterval` in `useAgents` broke that — the roster was polled even
 * while the Team panel was closed. The hook now takes `enabled` (mirroring
 * `useLiveSessions({ enabled: teamOpen })`): closed = no read and no timer;
 * open = read immediately and refresh gently while open; closing stops it.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useAgents } from "../use-agents";

function response(body: unknown): Response {
  return { ok: true, json: async () => body } as unknown as Response;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useAgents reads only while the Team panel is open", () => {
  it("makes ZERO requests while disabled (closed panel), even across a long idle window", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => response({ agents: [], orchestrator: null }));
    vi.stubGlobal("fetch", fetchImpl);

    const { result } = renderHook(() =>
      useAgents({ endpoint: "/api/v0/agents", enabled: false }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });

  it("reads on open, refreshes while open, and stops polling when closed again", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => response({ agents: [], orchestrator: null }));
    vi.stubGlobal("fetch", fetchImpl);

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useAgents({ endpoint: "/api/v0/agents", enabled }),
      { initialProps: { enabled: false } },
    );
    expect(fetchImpl).not.toHaveBeenCalled();

    await act(async () => {
      rerender({ enabled: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // 5 s interval while open: two more reads over 10 s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    // Closing the panel cancels the interval: no further reads. Rerender in its
    // own act so the effect cleanup commits BEFORE the timers advance.
    await act(async () => {
      rerender({ enabled: false });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("still reads once on mount when a host omits enabled (default true)", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => response({ agents: [], orchestrator: null }));
    vi.stubGlobal("fetch", fetchImpl);

    renderHook(() => useAgents({ endpoint: "/api/v0/agents" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
