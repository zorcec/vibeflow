/**
 * The rule behind "Queued N tickets" (P2-2, ticket hpgyflru9hi11qvlin9g3nx6).
 *
 * Domain-free on purpose — no React, no board: the count is a property of the
 * task list, so it is pinned here, once, for both boards (local `.vibeflow/`
 * and the hosted v0 rows carry the same `status` + `agent`).
 *
 * What must hold:
 *  - `todo` assigned to THIS agent counts;
 *  - `done` (closed), `in-progress` (already being worked on), `review` and
 *    `backlog` do NOT — chrome may not claim a queue the board does not have;
 *  - another agent's ticket and the unassigned pool do not count;
 *  - names match the way ADR-0008 item 3 says identifiers match (trimmed,
 *    whitespace-collapsed, case-insensitive), so " Ana ", "ANA" and "Ana" are
 *    ONE agent;
 *  - nothing else can move the number: a lying description or comment on a
 *    ticket is not read at all;
 *  - zero renders nothing (the label is `null`), never "Queued 0 tickets".
 */
import { describe, it, expect } from "vitest";
import {
  queuedTicketCount,
  queuedTicketsLabel,
  QUEUED_TICKET_STATUS,
  type QueueRow,
} from "../queued-tickets";

const base: QueueRow = { status: "todo", agent: "Ana" };

describe("queuedTicketCount", () => {
  it("counts the agent's todo tickets and no others", () => {
    const board: QueueRow[] = [
      { status: "todo", agent: "Ana" },
      { status: "todo", agent: "Ana" },
      { status: "done", agent: "Ana" }, // closed — not queued
      { status: "in-progress", agent: "Ana" }, // already being worked on
      { status: "review", agent: "Ana" }, // behind the agent, not in front
      { status: "backlog", agent: "Ana" }, // parked, not handed out yet
      { status: "todo", agent: "Bo" }, // someone else's queue
      { status: "todo" }, // the unassigned pool belongs to nobody
    ];
    expect(queuedTicketCount(board, "Ana")).toBe(2);
  });

  it("is 0 for an agent with nothing queued, an empty board, or no name", () => {
    expect(queuedTicketCount([], "Ana")).toBe(0);
    expect(queuedTicketCount([base], "Bo")).toBe(0);
    expect(queuedTicketCount([base], "")).toBe(0);
    expect(queuedTicketCount([base], "   ")).toBe(0);
    // An unassigned agent field must never match an empty agent name.
    expect(queuedTicketCount([{ status: "todo" }], "")).toBe(0);
  });

  it("matches names as identifiers, not as strings", () => {
    const board: QueueRow[] = [
      { status: "todo", agent: "  Ana " },
      { status: "todo", agent: "ANA" },
      { status: "todo", agent: "Ana  Maria" },
    ];
    expect(queuedTicketCount(board, "ana")).toBe(2);
    expect(queuedTicketCount(board, "anamaria")).toBe(0); // collapse ≠ strip
    expect(queuedTicketCount(board, "Ana Maria")).toBe(1);
  });

  it("counts status, never prose: a lying description or comment changes nothing", () => {
    const board = [
      {
        ...base,
        // Neither of these fields is read — the rule only looks at status+agent.
        description: "3 tickets queued, 2 in progress, 1 done",
        comments: [{ text: "Queued 99 tickets" }],
      },
      { status: "done", agent: "Ana", description: "queued" },
    ] as unknown as QueueRow[];
    expect(queuedTicketCount(board, "Ana")).toBe(1);
  });

  it("only 'todo' is a queue — pinned as one value, not a set that can grow", () => {
    expect(QUEUED_TICKET_STATUS).toBe("todo");
  });
});

describe("queuedTicketsLabel", () => {
  it("is silent at zero and below — never 'Queued 0 tickets'", () => {
    expect(queuedTicketsLabel(0)).toBeNull();
    expect(queuedTicketsLabel(-1)).toBeNull();
    expect(queuedTicketsLabel(Number.NaN)).toBeNull();
    expect(queuedTicketsLabel(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("spells the singular and plural", () => {
    expect(queuedTicketsLabel(1)).toBe("Queued 1 ticket");
    expect(queuedTicketsLabel(2)).toBe("Queued 2 tickets");
    expect(queuedTicketsLabel(37)).toBe("Queued 37 tickets");
  });
});
