// @vitest-environment jsdom
/**
 * "Queued N tickets" panel chrome (P2-2, ticket hpgyflru9hi11qvlin9g3nx6).
 *
 * The review's finding (koep5np0, F9) was that the acceptance named no test and
 * the implied ones were transcript assertions: "a turn that ends with work still
 * running says so" passes whether or not the NUMBER is right. So this file pins
 * the number, end to end, on one fixture:
 *
 *   Ana: 2 tickets `todo`  (queued)   · 1 ticket `done` (not queued)
 *   Bo:  1 ticket `todo`              (not Ana's)
 *   —:   1 ticket `todo`, unassigned  (nobody's)
 *
 * and the SAME fixture feeds the real rule (`queuedTicketCount`) into the real
 * panel, so the rendered line is the count of the board, not of a string:
 *
 *  - it must read exactly `Queued 2 tickets` — three would mean the closed
 *    ticket was counted, one would mean a `todo` was dropped;
 *  - the finished ticket's title and the other agent's title must not appear at
 *    all, because neither belongs to this queue;
 *  - an agent with nothing queued renders NO line — never "Queued 0".
 *
 * Proven to BITE before committing: hardcoding the count to 0 and then to 3
 * each turn this file red; the chrome being absent from the header turns it red
 * in every case that expects the line.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { AgentStreamChat, type ChatTransport, type ChatFrame } from "../AgentStreamChat";
import { queuedTicketCount, type QueueRow } from "../../queued-tickets";

/** One board row as the rule reads it — plus a title a human would recognise. */
type Row = QueueRow & { id: string; title: string };

/**
 * The fixture. Titles name what each row is FOR, so a rendered title in the
 * panel's chrome is a visible bug (the chrome states a number, never tickets).
 */
const BOARD: Row[] = [
  { id: "t1", title: "wire the queue chrome", status: "todo", agent: "Ana" },
  { id: "t2", title: "render the empty state", status: "todo", agent: "Ana" },
  { id: "t3", title: "already shipped this", status: "done", agent: "Ana" },
  { id: "t4", title: "Bo's own work", status: "todo", agent: "Bo" },
  { id: "t5", title: "nobody's yet", status: "todo" },
];

function fakeTransport(): ChatTransport {
  let handlers:
    | {
        onFrames: (frames: ChatFrame[], nextSeq: number, open: boolean) => void;
        onClose: (reason: string) => void;
      }
    | null = null;
  return {
    send: () => {},
    close: () => {},
    subscribe: (next) => {
      handlers = next;
      return () => {
        handlers = null;
      };
    },
  };
}

function renderPanel(agent: string, queuedTickets: number) {
  return render(
    <AgentStreamChat
      agent={agent}
      chatId={`chat_${agent}`}
      transport={fakeTransport()}
      onClose={() => {}}
      queuedTickets={queuedTickets}
    />,
  );
}

/** The chrome element, or null when the panel rendered no line. */
function queueChrome(): HTMLElement | null {
  return document.querySelector<HTMLElement>("#agent-stream-queued");
}

describe("AgentStreamChat — 'Queued N tickets' chrome", () => {
  it("counts the agent's open tickets and never the closed one", () => {
    const queued = queuedTicketCount(BOARD, "Ana");

    // The rule itself, before the panel: 2 open, 1 closed, 1 someone else's,
    // 1 unassigned.
    expect(queued).toBe(2);

    renderPanel("Ana", queued);

    expect(screen.getByText("Queued 2 tickets")).toBeInTheDocument();
    // Wrong-number guards, spelled out: 3 counts the done ticket, 1 drops one.
    expect(screen.queryByText("Queued 3 tickets")).not.toBeInTheDocument();
    expect(screen.queryByText("Queued 1 ticket")).not.toBeInTheDocument();
    // The chrome states a count, never a ticket — and never someone else's.
    expect(screen.queryByText(/already shipped this/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Bo's own work/)).not.toBeInTheDocument();
    expect(screen.queryByText(/nobody's yet/)).not.toBeInTheDocument();
  });

  it("carries the number as data, so a browser pin reads it without the copy", () => {
    renderPanel("Ana", queuedTicketCount(BOARD, "Ana"));
    const chrome = queueChrome();
    expect(chrome).not.toBeNull();
    expect(chrome?.getAttribute("data-queued")).toBe("2");
  });

  it("says nothing at all when the agent has nothing queued", () => {
    // Bo has exactly one open ticket; the unassigned one is nobody's.
    expect(queuedTicketCount(BOARD, "Bo")).toBe(1);
    // Carla is not on this board — an agent with a queue of zero.
    const zero = queuedTicketCount(BOARD, "Carla");
    expect(zero).toBe(0);

    renderPanel("Carla", zero);

    expect(queueChrome()).toBeNull();
    expect(screen.queryByText(/Queued/)).not.toBeInTheDocument();
    // "Queued 0 tickets" is the failure mode this pins against.
    expect(screen.queryByText(/0 tickets/)).not.toBeInTheDocument();
  });

  it("does not flicker: a re-render with the same number keeps one identical line", () => {
    const queued = queuedTicketCount(BOARD, "Ana");
    const view = renderPanel("Ana", queued);
    const first = queueChrome();
    expect(first).not.toBeNull();

    // The panel re-renders for reasons that have nothing to do with the queue
    // (a streamed token, a WS patch). The line must be the same element with
    // the same number, not a blink between two values.
    view.rerender(
      <AgentStreamChat
        agent="Ana"
        chatId="chat_Ana"
        transport={fakeTransport()}
        onClose={() => {}}
        queuedTickets={queued}
      />,
    );

    const second = queueChrome();
    expect(second).toBe(first);
    expect(second?.textContent).toBe("Queued 2 tickets");
  });

  it("spells the singular, because '1 tickets' reads as a bug", () => {
    renderPanel("Bo", queuedTicketCount(BOARD, "Bo"));
    expect(screen.getByText("Queued 1 ticket")).toBeInTheDocument();
  });
});

afterEach(() => {
  // The panel rehydrates its agent's conversation from sessionStorage
  // (j0pdujxqahbncilwyhmoa0mn); one test must not open the next with history.
  sessionStorage.clear();
  vi.restoreAllMocks();
});
