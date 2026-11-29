// @vitest-environment jsdom
/**
 * Send→agent button on the card (mock #5b, ticket vk4k14rtd255cb3t4l5nixp7).
 *
 * Pins the ticket's contract:
 * - the trigger's in-flow box is IDENTICAL before and after the roster
 *   resolves (the popover portals out of the card — the card rect cannot
 *   shift with the roster);
 * - the popover opens/closes via click, Escape, outside click and keyboard,
 *   and `aria-expanded` tracks it;
 * - an EMPTY roster disables the trigger with the "no live agent" tooltip;
 * - selecting a row POSTs the message route with the @agent addressed text;
 * - a server 409 surfaces INLINE (and its roster flips the trigger honest);
 * - a closed button performs NO fetch over six intervals (roster on open only).
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import { TaskCard } from "../TaskCard";
import { SEND_TO_AGENT_DISABLED_TIP } from "../SendToAgentButton";
import type { Task, Column, TaskStatus } from "../../types";

const FEED = "/api/notifications";
const SUBS = "/api/notifications/subscribers";
const TASK_ID = "send-agent-task";

interface World {
  roster: unknown;
  post?: (body: Record<string, unknown>) => { status: number; body: unknown };
}

function json(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function installFetch(world: World) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/subscribers")) return json(world.roster);
    if (init?.method === "POST") {
      const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
      const answer = world.post?.(parsed) ?? { status: 200, body: { success: true } };
      return json(answer.body, answer.status);
    }
    return json({ notifications: [] });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function col(id: TaskStatus): Column {
  return { id, label: id, color: "#888", accent: "#888" };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return { id: TASK_ID, title: "Ship it", status: "todo", ...overrides };
}

function renderCard(wired = true) {
  const task = makeTask();
  const view = render(
    <TaskCard
      task={task}
      col={col("todo")}
      allTasks={[task]}
      onOpen={vi.fn()}
      onDragStart={vi.fn()}
      {...(wired
        ? {
            sendToAgent: {
              endpoint: FEED,
              subscribersEndpoint: SUBS,
            },
          }
        : {})}
    />,
  );
  const article = view.container.querySelector("article[data-role='task-card']")!;
  return { ...view, article: article as HTMLElement };
}

const ROSTER = {
  subscribers: [
    {
      subscriberId: "sub-1",
      agent: "ci-bot",
      user: "local",
      registeredAt: 1,
      lastSeenAt: 999,
      status: { text: "reviewing PR", at: 999 },
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("TaskCard send-to-agent button", () => {
  it("keeps the card geometry: the trigger box is identical before and after the roster resolves", async () => {
    installFetch({ roster: ROSTER });
    const { article, container } = renderCard();
    const trigger = screen.getByRole("button", { name: "Send to agent" });
    const rectBefore = JSON.stringify(article.getBoundingClientRect());
    const styleBefore = trigger.getAttribute("style");
    const cardButtonsBefore = container.querySelectorAll("article button").length;

    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    await screen.findByRole("button", { name: /ci-bot/ });
    await act(async () => {});

    // The roster rows live in the portalled popover, never inside the card.
    expect(container.querySelectorAll("article button").length).toBe(
      cardButtonsBefore,
    );
    expect(JSON.stringify(article.getBoundingClientRect())).toBe(rectBefore);
    expect(trigger.getAttribute("style")).toBe(styleBefore);
    // Always in flow — no absolute/hidden box that could collapse at rest.
    expect(getComputedStyle(trigger).position).not.toBe("absolute");
    expect(trigger).toHaveStyle({ width: "22px", height: "22px" });
  });

  it("renders no affordance at all for an unwired host", () => {
    installFetch({ roster: ROSTER });
    renderCard(false);
    expect(
      screen.queryByRole("button", { name: "Send to agent" }),
    ).not.toBeInTheDocument();
  });

  it("opens and closes via click, Escape, outside click and keyboard, with honest aria-expanded", async () => {
    const fetchMock = installFetch({ roster: ROSTER });
    renderCard();
    const trigger = screen.getByRole("button", { name: "Send to agent" });

    // Click opens.
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await screen.findByRole("dialog");

    // Escape closes.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Outside click closes (it must be open first).
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Keyboard: focus + Enter opens, Escape closes again.
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // The dialog is reachable with a click on a roster row (touch/pointer).
    fireEvent.click(trigger);
    const row = await screen.findByRole("button", { name: /ci-bot/ });
    expect(row).toBeInTheDocument();
    // All fetches so far are roster reads — nothing was sent by opening.
    expect(
      fetchMock.mock.calls.every(([url]) => String(url).includes("subscribers")),
    ).toBe(true);
  });

  it("clamps the popover to the viewport when the trigger sits on the last 268 px", async () => {
    installFetch({ roster: ROSTER });
    renderCard();
    const trigger = screen.getByRole("button", { name: "Send to agent" });
    // A stubbed rect at `innerHeight - 20`: without the 268 px budget the
    // popover's 260 maxHeight would run ~250 px off the bottom of the screen.
    const bottom = window.innerHeight - 20;
    trigger.getBoundingClientRect = () =>
      ({
        bottom,
        top: bottom - 22,
        left: 0,
        right: 40,
        width: 22,
        height: 22,
        x: 0,
        y: bottom - 22,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.click(trigger);
    await screen.findByRole("dialog");

    const top = Number.parseFloat(screen.getByRole("dialog").style.top);
    expect(Number.isNaN(top)).toBe(false);
    expect(top + 260).toBeLessThanOrEqual(window.innerHeight);
  });

  it("an empty roster disables the trigger with the 'no live agent' tooltip", async () => {
    installFetch({ roster: { subscribers: [] } });
    renderCard();
    const trigger = screen.getByRole("button", { name: "Send to agent" });
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    await screen.findByText(SEND_TO_AGENT_DISABLED_TIP);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("title", SEND_TO_AGENT_DISABLED_TIP);
  });

  it("selecting a row POSTs the message route with the @agent addressed text", async () => {
    const post = vi.fn((_b: Record<string, unknown>) => ({
      status: 200,
      body: { success: true },
    }));
    const fetchMock = installFetch({ roster: ROSTER, post });
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    const row = await screen.findByRole("button", { name: /ci-bot/ });
    fireEvent.click(row);
    await act(async () => {});

    expect(post).toHaveBeenCalledTimes(1);
    const body = post.mock.calls[0][0];
    expect(body.taskId).toBe(TASK_ID);
    expect(body.subscriberId).toBe("sub-1");
    expect(String(body.text)).toMatch(/^@ci-bot Ship it — http/);

    const sendCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === `${FEED}/message` && init?.method === "POST",
    );
    expect(sendCall).toBeDefined();
    // Exactly one send — never on hover, never on render.
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) => init?.method === "POST",
      ),
    ).toHaveLength(1);
    // Success closes the popover.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("surfaces the server's 409 inline and adopts its roster", async () => {
    installFetch({
      roster: ROSTER,
      post: () => ({
        status: 409,
        body: {
          error: "no live agent with that subscriberId",
          code: "NO_LIVE_AGENT",
          details: { roster: [] },
        },
      }),
    });
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    const row = await screen.findByRole("button", { name: /ci-bot/ });
    fireEvent.click(row);
    const errorLine = await screen.findByRole("status");
    expect(errorLine).toHaveAttribute("data-role", "send-to-agent-error");
    expect(errorLine.textContent).toContain("no live agent");
    // The 409 roster (now empty) flipped the button honest.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Send to agent" })).toBeDisabled();
  });

  it("a closed button performs no fetch over six intervals (roster is read on open only)", async () => {
    vi.useFakeTimers();
    const fetchMock = installFetch({ roster: ROSTER });
    renderCard();
    // One open → one roster read.
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    const afterOpen = fetchMock.mock.calls.length;

    // Six idle minutes closed: zero further requests.
    act(() => {
      vi.advanceTimersByTime(6 * 60_000);
    });
    await act(async () => {});
    expect(fetchMock.mock.calls.length).toBe(afterOpen);
    expect(afterOpen).toBeLessThanOrEqual(1);
  });
});
