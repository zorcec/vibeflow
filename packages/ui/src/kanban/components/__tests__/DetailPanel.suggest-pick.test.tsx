// @vitest-environment jsdom
/**
 * Picking a suggestion from the portaled dropdown is not an outside click
 * (ticket by2g4rfl6y1ubexq32w5jbg4 — "Picking a person/agent in comment
 * opens a modal").
 *
 * The mention/task-ref dropdowns render through a portal into
 * `document.body` (position: fixed), so their nodes sit OUTSIDE
 * `panelRef` while belonging to the panel's comment input. The
 * document-level outside-click handler used to treat a pick as a click
 * outside the panel: with a pending comment it raised the "Send comment?"
 * confirm under the operator's cursor, and with an empty comment it
 * closed the panel mid-pick. Same class as the type-picker guard that
 * already exists one block above.
 *
 * Pinned contract:
 *   1. A mousedown inside `[data-mention-suggest]` / `[data-task-ref-suggest]`
 *      neither opens the send-confirm nor calls onClose — with a pending
 *      comment AND with an empty one.
 *   2. The guard is SPECIFIC: a plain outside mousedown still raises the
 *      confirm when a comment is pending (the test would pass vacuously
 *      if the handler simply stopped running).
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { DetailPanel } from "../DetailPanel";
import type { Task } from "../../types";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "30-hex-task-id-0000000000",
    title: "Mention task",
    status: "todo",
    type: "Task",
    priority: null,
    description: "",
    tags: [],
    comments: [],
    files: [],
    links: [],
    createdAt: new Date("2026-12-09T00:00:00Z"),
    ...overrides,
  } as unknown as Task;
}

function apiStub() {
  return {
    loadComments: vi.fn().mockResolvedValue([]),
    loadFiles: vi.fn().mockResolvedValue([]),
    loadBadgeCounts: vi.fn().mockResolvedValue({ comments: 0, files: 0 }),
  } as unknown as React.ComponentProps<typeof DetailPanel>["api"];
}

function renderCommentsPanel(onClose = vi.fn()) {
  render(
    <DetailPanel
      open={true}
      task={makeTask()}
      tab="comments"
      baseUrl="http://localhost:3700"
      api={apiStub()}
      onClose={onClose}
      onCreate={vi.fn()}
      onDelete={vi.fn()}
      onPatch={vi.fn()}
      onFilePreview={vi.fn()}
    />,
  );
  return { onClose };
}

function typeComment(text: string) {
  fireEvent.change(screen.getByPlaceholderText("Add a comment… (markdown)"), {
    target: { value: text },
  });
}

/** A stand-in for the portaled dropdown: same attributes, same body placement. */
function portalTarget(dataAttr: "data-mention-suggest" | "data-task-ref-suggest") {
  const el = document.createElement("div");
  el.setAttribute(dataAttr, "true");
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document
    .querySelectorAll("[data-mention-suggest], [data-task-ref-suggest]")
    .forEach((el) => el.remove());
});

describe("suggestion picks are exempt from the panel outside-click close", () => {
  it("a mention pick with a pending comment does NOT raise the send-confirm", () => {
    const { onClose } = renderCommentsPanel();
    typeComment("@ali");

    const option = portalTarget("data-mention-suggest");
    fireEvent.mouseDown(option);

    expect(screen.queryByText("Send comment?")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a task-ref pick with an empty comment does NOT close the panel", () => {
    const { onClose } = renderCommentsPanel();

    const option = portalTarget("data-task-ref-suggest");
    fireEvent.mouseDown(option);

    expect(screen.queryByText("Send comment?")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("the guard is specific: a plain outside mousedown still raises the confirm", () => {
    const { onClose } = renderCommentsPanel();
    typeComment("@ali");

    const outside = document.createElement("div");
    document.body.appendChild(outside);
    fireEvent.mouseDown(outside);

    // The pending comment asks first — the whole point of the handler.
    expect(screen.getByText("Send comment?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
