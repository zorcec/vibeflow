// @vitest-environment jsdom
/**
 * Board-scoped card activity read (mock #5a, ticket c5n5rgg4j8dhodyllzxv1dsy).
 *
 * The whole point of the surface: ONE `GET {endpoint}?limit=200` per refresh
 * feeds every card. 30 rendered cards ⇒ exactly ONE request — never 30
 * per-card `?taskId=` polls (the stage-board-idle regression). A hidden tab
 * performs NO read and re-reads when it becomes visible again.
 */
import React from "react";
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom";
import { KanbanBoard } from "../KanbanBoard";
import type { Task, TaskStatus } from "../../types";

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {};
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setVisibility("visible");
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

function makeTasks(count: number): Task[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `t${i + 1}`,
    title: `Task ${i + 1}`,
    status: "todo" as TaskStatus,
  }));
}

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

function renderBoard(tasks: Task[]) {
  return render(
    <KanbanBoard
      tasks={tasks}
      visibleCols={["backlog", "todo", "in-progress", "review", "done"]}
      searchQuery=""
      onOpenPanel={vi.fn()}
      onDrop={vi.fn()}
      activity={{ endpoint: "/api/notifications" }}
    />,
  );
}

describe("KanbanBoard board-scoped activity read", () => {
  it("30 cards ⇒ exactly ONE board-scoped fetch per interval, never one per card", async () => {
    vi.useFakeTimers();
    const fetchMock = installFetch([FEED_EVENT]);
    const { container } = renderBoard(makeTasks(30));
    await act(async () => {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [firstUrl] = fetchMock.mock.calls[0];
    expect(String(firstUrl)).toBe("/api/notifications?limit=200");
    // Board-scoped: NO per-card taskId dimension anywhere in the URL.
    expect(String(firstUrl)).not.toContain("taskId");

    // One request per refresh tick — not 30.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Exactly ONE card carries the line (only t1 had a delivered event).
    expect(
      container.querySelectorAll('[data-role="card-activity"]'),
    ).toHaveLength(1);
  });

  it("a hidden tab performs NO read; becoming visible re-reads once", async () => {
    setVisibility("hidden");
    const fetchMock = installFetch([]);
    const { container } = renderBoard(makeTasks(3));
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      container.querySelectorAll('[data-role="card-activity"]'),
    ).toHaveLength(0);

    act(() => {
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("absent delivery ⇒ no card-activity node on any card", async () => {
    const fetchMock = installFetch([
      // Events for tasks that are NOT on this board — nothing to render.
      { ...FEED_EVENT, taskId: "other-task" },
    ]);
    const { container } = renderBoard(makeTasks(5));
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      container.querySelectorAll('[data-role="card-activity"]'),
    ).toHaveLength(0);
  });
});
