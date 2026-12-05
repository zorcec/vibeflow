// @vitest-environment jsdom
/**
 * Activity-log placement (ticket z4w9fmtsjof7mvijpxc96wrn): the per-task
 * agent activity log belongs in ACTIVITIES, not Details, and the same write
 * must never appear twice on the tab.
 *
 * Pins:
 * - with an `activity` endpoint wired, the log mounts inside the ACTIVITY pane
 *   and NOT in the details pane;
 * - a host that wires no endpoint renders no log at all (no guessed route);
 * - the feed's own in-session change rows are suppressed when the log is
 *   mounted, so the tab shows ONE story (that suppression is what makes the
 *   move deduplicating rather than additive).
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { DetailPanel } from "../DetailPanel";
import type { Task } from "../../types";
import type { LocalChange } from "../shared/CommentsList";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "30-hex-task-id-0000000000",
    title: "Activity placement",
    status: "todo",
    type: "Task",
    priority: null,
    description: "",
    tags: [],
    comments: [],
    files: [],
    links: [],
    // ISO STRINGS, like the real records: CommentsList sorts with
    // `sortKey.localeCompare`, so a Date here would throw (the type says string).
    createdAt: "2026-12-05T00:00:00.000Z",
    updatedAt: "2026-12-05T00:00:00.000Z",
    ...overrides,
  } as unknown as Task;
}

function renderPanel(
  task: Task,
  extra: Partial<React.ComponentProps<typeof DetailPanel>> = {},
) {
  return render(
    <DetailPanel
      open
      task={task}
      tab="comments"
      baseUrl="http://localhost:3700"
      api={
        {
          loadComments: vi.fn().mockResolvedValue([]),
          loadFiles: vi.fn().mockResolvedValue([]),
          loadBadgeCounts: vi
            .fn()
            .mockResolvedValue({ comments: 0, files: 0 }),
        } as unknown as React.ComponentProps<typeof DetailPanel>["api"]
      }
      onClose={vi.fn()}
      onCreate={vi.fn()}
      onDelete={vi.fn()}
      onPatch={vi.fn()}
      onFilePreview={vi.fn()}
      {...extra}
    />,
  );
}

/** A feed answer the log accepts: one delivery for this task. */
function stubFeed(taskId: string): void {
  const body = {
    notifications: [
      {
        id: "evt_placement_1",
        ts: new Date().toISOString(),
        type: "task.create",
        taskId,
        actor: "agent",
        to: { status: "todo" },
      },
    ],
    nextTs: null,
    earliestTs: null,
    gap: false,
    truncated: false,
    count: 1,
    filteredCount: 0,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => body }) as Response),
  );
}

const CHANGE: LocalChange = {
  field: "status",
  from: "todo",
  to: "review",
  actor: "pi-1479",
  timestamp: new Date().toISOString(),
  sortKey: new Date().toISOString(),
  source: "cli",
  toStatus: "review",
} as unknown as LocalChange;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("activity log placement", () => {
  it("mounts the log in the ACTIVITY pane, never in the details pane", async () => {
    const task = makeTask();
    stubFeed(task.id);
    renderPanel(task, { activity: { endpoint: "/api/notifications" } });

    await waitFor(() => {
      expect(document.querySelector("#dp-activity-log")).not.toBeNull();
    });
    expect(
      document.querySelector("#dp-activity-pane #dp-activity-log"),
      "the log lives inside the activity pane",
    ).not.toBeNull();
    expect(
      document.querySelector("#dp-details-pane #dp-activity-log"),
      "the details pane must not carry the log any more",
    ).toBeNull();
  });

  it("renders no log at all when the host wires no activity endpoint", () => {
    renderPanel(makeTask());
    expect(document.querySelector("#dp-activity-log")).toBeNull();
    expect(screen.queryByText("ACTIVITY LOG")).not.toBeInTheDocument();
  });

  it("suppresses the feed's own change rows when the log is mounted (no duplicate story)", async () => {
    const task = makeTask();
    stubFeed(task.id);
    const { unmount } = renderPanel(task, {
      activity: { endpoint: "/api/notifications" },
      externalLocalChanges: [CHANGE],
    });
    await waitFor(() => {
      expect(document.querySelector("#dp-activity-log")).not.toBeNull();
    });
    // The same deliveries are reported by the LOG; the feed must not repeat
    // them — neither the write (change row) nor the lifecycle row.
    expect(screen.queryByText("Task created")).not.toBeInTheDocument();
    expect(screen.queryByText("Task edited")).not.toBeInTheDocument();
    // The in-session CHANGE row survives on purpose: it names the destination
    // ("status → review"), which the persisted log cannot know. The toggle only
    // exists because such a row is present.
    expect(document.querySelector("#dp-toggle-updates")).not.toBeNull();
    unmount();

    // Control: an UNWIRED host keeps the old behaviour — the lifecycle row
    // renders too (nothing dedupes it).
    renderPanel(makeTask(), { externalLocalChanges: [CHANGE] });
    expect(await screen.findByText("Task created")).toBeInTheDocument();
    expect(document.querySelector("#dp-toggle-updates")).not.toBeNull();
  });
});
