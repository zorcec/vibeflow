// @vitest-environment jsdom
/**
 * Card activity line (mock #5a, ticket c5n5rgg4j8dhodyllzxv1dsy).
 *
 * Pins the honesty rules:
 * - absent delivery ⇒ NO `card-activity` node (never a placeholder);
 * - wording comes from TaskActivityLog's `eventVerb`/`eventDetail`, so the
 *   card and the panel can never drift;
 * - the reduction takes the LAST delivered event (order-independent);
 * - >5 min ⇒ muted `idle, watching`, never a frozen age;
 * - one fixed-height ellipsised line: a long detail never changes the
 *   card's height.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { CardActivityLine, cardActivityReduce, CARD_ACTIVITY_IDLE_AFTER_MS } from "../CardActivityLine";
import {
  eventDetail,
  eventVerb,
  feedEventFrom,
} from "../TaskActivityLog";
import { TaskCard } from "../TaskCard";
import type { Task, Column, TaskStatus } from "../../types";

const NOW = Date.parse("2026-11-28T12:00:00.000Z");

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "e1",
    ts: new Date(NOW - 30_000).toISOString(),
    type: "task.comment",
    taskId: "task-a",
    actor: "board",
    agent: "ci-bot",
    to: { text: "pushed the fix" },
    ...overrides,
  };
}

function col(id: TaskStatus): Column {
  return { id, label: id, color: "#888", accent: "#888" };
}

afterEach(cleanup);

describe("cardActivityReduce", () => {
  it("keeps the LAST delivered event per task, regardless of answer order", () => {
    const older = event({ id: "e1", ts: new Date(NOW - 60_000).toISOString() });
    const newer = event({ id: "e2", ts: new Date(NOW - 5_000).toISOString(), type: "task.update", changed: ["status"] });
    for (const order of [[older, newer], [newer, older]]) {
      const map = cardActivityReduce(order);
      expect(map.size).toBe(1);
      const entry = map.get("task-a")!;
      expect(entry.agent).toBe("ci-bot");
      // eventVerb("task.update") + eventDetail(changed) — TaskActivityLog wording.
      expect(entry.text).toBe("updated status");
      expect(entry.at).toBe(Date.parse(new Date(NOW - 5_000).toISOString()));
    }
  });

  it("drops events with no taskId or no parseable ts (no honest age ⇒ no line)", () => {
    const map = cardActivityReduce([
      event({ taskId: undefined }),
      event({ ts: "not-a-date" }),
      event({ actor: "" }),
      event({ id: "" }),
    ]);
    expect(map.size).toBe(0);
  });

  it("a non-string `changed` entry is dropped the same way eventDetail drops it", () => {
    // The card reduces through the log's OWN parse, so a row the log would
    // half-drop can never read differently on the card than in the panel.
    const raw = event({ changed: [1, "x"] });
    const parsed = feedEventFrom(raw);
    expect(parsed).not.toBeNull();
    const detail = eventDetail(parsed!);
    const entry = cardActivityReduce([raw]).get("task-a")!;
    // The non-string `1` is dropped by BOTH parses, so the card's line and
    // the panel's detail stay word-for-word the same.
    expect(detail).toBe("x");
    expect(entry.text).toBe(`${eventVerb("task.comment")} ${detail}`);
  });
});

describe("CardActivityLine", () => {
  it("renders who · what · age on one fresh line", () => {
    render(
      <CardActivityLine
        entry={{ agent: "ci-bot", text: "commented", at: NOW - 12_000 }}
        now={NOW}
      />,
    );
    const line = document.querySelector('[data-role="card-activity"]')!;
    expect(line).toHaveAttribute("data-state", "fresh");
    expect(line.textContent).toContain("ci-bot");
    expect(line.textContent).toContain("commented");
    expect(line.textContent).toContain("12 s ago");
  });

  it("reads 'idle, watching', muted, past the 5-minute threshold", () => {
    render(
      <CardActivityLine
        entry={{
          agent: "ci-bot",
          text: "commented",
          at: NOW - CARD_ACTIVITY_IDLE_AFTER_MS - 1_000,
        }}
        now={NOW}
      />,
    );
    const line = document.querySelector('[data-role="card-activity"]')!;
    expect(line).toHaveAttribute("data-state", "idle");
    expect(line.textContent).toBe("idle, watching");
    expect(line.getAttribute("style")).toContain("var(--t-text-faint)");
    // The frozen age and agent name are gone — nothing can outlive its data.
    expect(line.textContent).not.toContain("ci-bot");
    expect(line.textContent).not.toContain("ago");
  });

  it("a long detail ellipsises inside a FIXED-height line (card height unchanged)", () => {
    const props = { agent: "ci-bot", at: NOW - 10_000 } as const;
    const short = render(
      <CardActivityLine entry={{ ...props, text: "commented" }} now={NOW} />,
    );
    const shortLine = document.querySelector(
      '[data-role="card-activity"]',
    ) as HTMLElement;
    const shortHeight = shortLine.style.height;
    expect(shortHeight).toBe("16px");
    // The TEXT span carries the single-line ellipsis contract.
    const shortText = shortLine.children[1] as HTMLElement;
    expect(shortText.style.whiteSpace).toBe("nowrap");
    short.unmount();

    render(
      <CardActivityLine
        entry={{
          ...props,
          text: `updated ${"status, priority, assignee, tags, description ".repeat(8)}`,
        }}
        now={NOW}
      />,
    );
    const longLine = document.querySelector(
      '[data-role="card-activity"]',
    ) as HTMLElement;
    expect(longLine.style.height).toBe(shortHeight);
    expect(longLine.style.height).toBe("16px");
    const longText = longLine.children[1] as HTMLElement;
    expect(longText.style.textOverflow).toBe("ellipsis");
    expect(longText.style.whiteSpace).toBe("nowrap");
  });
});

describe("TaskCard without a delivery", () => {
  it("renders NO card-activity node at all", () => {
    const task: Task = { id: "task-a", title: "No news", status: "todo" };
    const { container } = render(
      <TaskCard
        task={task}
        col={col("todo")}
        allTasks={[task]}
        onOpen={vi.fn()}
        onDragStart={vi.fn()}
      />,
    );
    expect(
      container.querySelector('[data-role="card-activity"]'),
    ).not.toBeInTheDocument();
  });

  it("renders the line after the meta row when the board reduced one", () => {
    const task: Task = { id: "task-a", title: "Has news", status: "todo" };
    const { container } = render(
      <TaskCard
        task={task}
        col={col("todo")}
        allTasks={[task]}
        onOpen={vi.fn()}
        onDragStart={vi.fn()}
        cardActivity={{ agent: "ci-bot", text: "commented", at: Date.now() - 10_000 }}
      />,
    );
    const line = container.querySelector('[data-role="card-activity"]')!;
    expect(line).toBeInTheDocument();
    // Sits INSIDE the card, AFTER the footer (meta row): the footer (the
    // badge-cluster row) precedes the line in document order.
    const article = container.querySelector("article")!;
    const footer = article.querySelector("div.flex.items-center");
    expect(article.contains(line)).toBe(true);
    expect(footer).not.toBeNull();
    expect(
      footer!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
