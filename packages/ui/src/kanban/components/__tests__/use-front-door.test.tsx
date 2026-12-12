// @vitest-environment jsdom
/**
 * The front-door READ shared by both hosts (tickets wanmh9ms, fq9kifuh).
 *
 * Pinned here: it resolves what the board said and nothing else, a failure is
 * silence rather than an error state, and it does NOT poll — the board's "zero
 * polling while closed" property survives this feature.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { useFrontDoorAgent } from "../use-front-door";

function response(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as unknown as Response;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useFrontDoorAgent", () => {
  it("starts with no front door and adopts what the board returned", async () => {
    const fetchImpl = vi.fn(async () =>
      response({ agents: [], orchestrator: "Ada", frontDoor: { id: "a1", name: "Ada" } }),
    );
    const { result } = renderHook(() =>
      useFrontDoorAgent({ endpoint: "/api/v0/agents", fetchImpl }),
    );
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toEqual({ id: "a1", name: "Ada" }));
  });

  it("stays null when the board has not chosen a front door", async () => {
    const fetchImpl = vi.fn(async () => response({ agents: [], orchestrator: null }));
    const { result } = renderHook(() =>
      useFrontDoorAgent({ endpoint: "/api/v0/agents", fetchImpl }),
    );
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });

  it("swallows a failure instead of turning the header into an error state", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });
    const { result } = renderHook(() =>
      useFrontDoorAgent({ endpoint: "/api/v0/agents", fetchImpl }),
    );
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });

  it("does not poll: no fetch happens on a timer", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => response({ frontDoor: { name: "Ada" } }));
    renderHook(() => useFrontDoorAgent({ endpoint: "/api/v0/agents", fetchImpl }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("re-reads when the tab regains focus, because promotion happens elsewhere", async () => {
    const fetchImpl = vi.fn(async () => response({ frontDoor: { name: "Ada" } }));
    renderHook(() => useFrontDoorAgent({ endpoint: "/api/v0/agents", fetchImpl }));
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
  });
});
