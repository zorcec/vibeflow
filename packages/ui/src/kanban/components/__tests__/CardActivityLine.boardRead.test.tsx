// @vitest-environment jsdom
/**
 * The ONE board-scoped activity read (mock #5a, deep review #2 T1).
 *
 * The regression this pins: 30 cards each polling `?taskId=` instead of the
 * board reading ONCE. The hook in `CardActivityLine.tsx` is where such a
 * per-card read would live, so the pins sit here — the board-level twin
 * (`KanbanBoard.card-activity.test.tsx`) proves the rendering off the same
 * map.
 *
 * - 30 cards ⇒ ONE fetch per interval, URL has `?limit=200` and NO `taskId=`;
 * - a hidden tab performs ZERO reads;
 * - becoming visible again performs exactly ONE.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import {
  CARD_ACTIVITY_POLL_MS,
  useBoardCardActivity,
} from "../CardActivityLine";

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setVisibility("visible");
});

const FEED_EVENT = {
  id: "e1",
  ts: new Date().toISOString(),
  type: "task.comment",
  taskId: "t1",
  actor: "board",
  agent: "ci-bot",
  to: { text: "pushed the fix" },
};

function installFetch(notifications: unknown[]) {
  const fn = vi.fn(async (_input?: unknown, _init?: RequestInit) =>
    ({
      ok: true,
      status: 200,
      json: async () => ({ notifications }),
    }) as Response,
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** 30 cards, all rendered off the ONE map the hook returns. */
function BoardProbe({ cards }: { cards: number }) {
  const activity = useBoardCardActivity("/api/notifications");
  return (
    <div>
      {Array.from({ length: cards }, (_, i) => (
        <span
          key={i}
          data-testid="card"
          data-entry={
            activity?.entries.has(`t${i + 1}`) === true ? "yes" : "no"
          }
        />
      ))}
    </div>
  );
}

describe("useBoardCardActivity — the board-scoped read", () => {
  it("30 cards ⇒ ONE fetch per interval, URL has ?limit=200 and NO taskId=", async () => {
    vi.useFakeTimers();
    const fetchMock = installFetch([FEED_EVENT]);
    render(<BoardProbe cards={30} />);
    await act(async () => {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [firstUrl] = fetchMock.mock.calls[0];
    expect(String(firstUrl)).toBe("/api/notifications?limit=200");
    // Board-scoped: NO per-card taskId dimension anywhere in the URL.
    expect(String(firstUrl)).not.toContain("taskId");
    // All 30 cards rendered off that ONE answer — one of them has news.
    const rendered = screen.getAllByTestId("card");
    expect(rendered).toHaveLength(30);
    expect(rendered.filter((c) => c.dataset.entry === "yes")).toHaveLength(1);

    // One request per refresh tick — never 30.
    act(() => {
      vi.advanceTimersByTime(CARD_ACTIVITY_POLL_MS);
    });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a hidden tab performs ZERO reads; becoming visible again performs exactly one", async () => {
    setVisibility("hidden");
    const fetchMock = installFetch([]);
    render(<BoardProbe cards={30} />);
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => {
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
