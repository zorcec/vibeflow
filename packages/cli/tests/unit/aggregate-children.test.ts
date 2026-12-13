/**
 * THE AGGREGATE READ (workflow §12.1 stage 8 + stage 10, §12.2; ticket
 * wac9e6v3y1fdffb96em0m8kp).
 *
 * `core/aggregate-children.ts` answers "what came back from the children?"
 * from the board alone: one row per child with its status, the board's
 * verdict, and the `changed[]` summary from its result block — or an honest
 * sentence when the child has none. This suite pins the PURE half (the CLI
 * wiring, including "one report, two renderings", lives in
 * `tests/unit/tasks-aggregate.test.ts`):
 *
 *  - the block is read by the SHARED parser (`@vibeflow-tools/shared`
 *    `parseResultBlock`), newest parseable comment first, soft-deleted and
 *    system comments skipped;
 *  - a child with no block is reported BY NAME, never as a blank line;
 *  - the verdict comes from the board, and a block that CONTRADICTS it is
 *    printed — that disagreement is the reason the aggregate exists;
 *  - `assembleReport` decides the order ONCE (review first: what waits on a
 *    human), so the two renderings cannot disagree.
 */
import { describe, it, expect } from "vitest";
import { parseResultBlock } from "@vibeflow-tools/shared";
import {
  aggregateChild,
  boardVerdict,
  buildAggregateReport,
  assembleReport,
  renderAggregate,
  renderChildLine,
  summarizeChanged,
  type ChildAggregateRow,
} from "../../src/core/aggregate-children.js";
import type { TaskComment } from "../../src/core/types.js";

/** A result block as a worker writes it — last thing in the comment. */
function withBlock(block: unknown, preamble = "**Done.** Suite green."): string {
  return `${preamble}\n\n\`\`\`json\n${JSON.stringify(block)}\n\`\`\``;
}

const DONE_BLOCK = {
  done: true,
  changed: ["packages/cli/src/index.ts"],
  blocked: null,
  verify: "pass",
};

const BLOCKED_BLOCK = {
  done: false,
  changed: ["packages/cli/src/core/aggregate-children.ts"],
  blocked: "Need an owner decision on branch naming.",
  verify: "cannot",
};

function comment(
  text: string,
  extra: Partial<TaskComment> = {},
): TaskComment {
  return {
    id: `c-${text.length}`,
    author: "agent",
    text,
    createdAt: "2026-12-13T10:00:00.000Z",
    ...extra,
  };
}

describe("boardVerdict", () => {
  it("maps the tri-state board flag, never the block's own claim", () => {
    expect(boardVerdict({ verified: true })).toBe("pass");
    expect(boardVerdict({ verified: false })).toBe("fail");
    expect(boardVerdict({})).toBe("none");
  });
});

describe("aggregateChild", () => {
  it("reads the block out of the child's comments", () => {
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "review",
      verified: true,
      comments: [comment(withBlock(DONE_BLOCK))],
    });
    expect(row.block).toEqual(DONE_BLOCK);
    expect(row.note).toBeNull();
    expect(row.verdict).toBe("pass");
    expect(row.status).toBe("review");
  });

  it("uses the SHARED parser, so the submit warning and the report cannot drift", () => {
    const text = withBlock(DONE_BLOCK);
    const shared = parseResultBlock(text);
    if (!shared.ok) throw new Error("fixture block must parse");
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "review",
      verified: true,
      comments: [comment(text)],
    });
    expect(row.block).toEqual(shared.block);
  });

  it("keeps the result when a worker answers a question afterwards", () => {
    // Newest-first is the rule: a follow-up comment without a block does not
    // un-submit the ticket.
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "review",
      verified: true,
      comments: [
        comment(withBlock(DONE_BLOCK)),
        comment("Thanks — answering the review question: yes, the flag is off."),
      ],
    });
    expect(row.block).toEqual(DONE_BLOCK);
  });

  it("skips soft-deleted and system comments", () => {
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "review",
      comments: [
        comment(withBlock(DONE_BLOCK), { deleted: true }),
        comment(withBlock(BLOCKED_BLOCK), { type: "system" }),
      ],
    });
    expect(row.block).toBeNull();
    expect(row.note).toBe("no comments yet — the child has not reported");
  });

  it("says by name that nothing has been reported yet", () => {
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "todo",
      comments: [],
    });
    expect(row.block).toBeNull();
    expect(row.note).toBe("no comments yet — the child has not reported");
    expect(row.verdict).toBe("none");
  });

  it("quotes the shared 'no block found' message when comments exist without one", () => {
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "review",
      comments: [comment("**Done.** Changed index.ts, suite green.")],
    });
    expect(row.block).toBeNull();
    expect(row.note).toContain("No result block found in this comment");
    expect(row.note).toContain('"changed"');
  });

  it("names the broken field when the block is malformed", () => {
    const row = aggregateChild({
      id: "child0001",
      title: "Child one",
      status: "review",
      comments: [
        comment(
          [
            "**Done.**",
            "```json",
            '{ "done": true, "changed": ["a.ts"], "blocked": null }',
            "```",
          ].join("\n"),
        ),
      ],
    });
    expect(row.block).toBeNull();
    expect(row.note).toContain("The result block is not usable");
    expect(row.note).toContain("`verify` is missing");
  });
});

describe("summarizeChanged", () => {
  it("shows up to three paths and counts the rest", () => {
    expect(summarizeChanged([])).toBe("(no paths)");
    expect(summarizeChanged(["a.ts"])).toBe("a.ts");
    expect(summarizeChanged(["a.ts", "b.ts"])).toBe("a.ts, b.ts");
    expect(
      summarizeChanged(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]),
    ).toBe("a.ts, b.ts, c.ts +2 more");
  });
});

describe("renderChildLine", () => {
  const base = {
    id: "child0001",
    title: "Child one",
    status: "review",
  } as const;

  it("carries id, status, the board verdict and the changed summary", () => {
    const line = renderChildLine({
      ...base,
      verdict: "pass",
      block: DONE_BLOCK,
      note: null,
    });
    expect(line).toContain("child0001");
    expect(line).toContain("review");
    expect(line).toContain("verdict=pass");
    expect(line).toContain("changed: packages/cli/src/index.ts");
    // done=true is the expected review case: printing it would bury the
    // exceptions.
    expect(line).not.toContain("done=false");
  });

  it("shows the blocker and done=false on one line each", () => {
    const line = renderChildLine({
      ...base,
      status: "in-progress",
      verdict: "none",
      block: {
        ...BLOCKED_BLOCK,
        blocked: "Need a decision\non branch naming.",
      },
      note: null,
    });
    expect(line).toContain("done=false");
    expect(line).toContain('blocked: "Need a decision on branch naming."');
    // A sentence stays on ONE line, whatever the worker typed.
    expect(line.split("\n")).toHaveLength(1);
  });

  it("prints a block verdict that contradicts the board badge", () => {
    const line = renderChildLine({
      ...base,
      verdict: "fail",
      block: { ...DONE_BLOCK, verify: "pass" },
      note: null,
    });
    expect(line).toContain("result-verify=pass (board: fail)");
  });

  it("treats the block's 'cannot' as the board's 'no badge', not a disagreement", () => {
    const line = renderChildLine({
      ...base,
      verdict: "none",
      block: { ...DONE_BLOCK, verify: "cannot" },
      note: null,
    });
    expect(line).not.toContain("result-verify");
  });

  it("names the missing block instead of printing a blank line", () => {
    const line = renderChildLine({
      ...base,
      status: "todo",
      verdict: "none",
      block: null,
      note: "no comments yet — the child has not reported",
    });
    expect(line).toContain("NO RESULT BLOCK YET");
    expect(line).toContain("no comments yet");
    expect(line.trim()).not.toBe("");
  });
});

describe("renderAggregate", () => {
  it("says so when a parent has no children", () => {
    const lines = renderAggregate({
      parent: { id: "parent01", title: "Parent" },
      children: [],
      withResultBlock: 0,
      withoutResultBlock: 0,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("no children — nothing to aggregate.");
  });

  it("counts what carries a block and what does not", () => {
    const rows: ChildAggregateRow[] = [
      {
        id: "child0001",
        title: "One",
        status: "review",
        verdict: "pass",
        block: DONE_BLOCK,
        note: null,
      },
      {
        id: "child0002",
        title: "Two",
        status: "todo",
        verdict: "none",
        block: null,
        note: "no comments yet — the child has not reported",
      },
    ];
    const lines = renderAggregate(assembleReport({ id: "p", title: "P" }, rows));
    expect(lines[0]).toContain("(2 children)");
    expect(lines[lines.length - 1]).toBe("1 with a result block · 1 without");
    // header + 2 rows + count
    expect(lines).toHaveLength(4);
    // The singular spelling, so the header never reads "(1 children)".
    const single = renderAggregate(
      assembleReport({ id: "p", title: "P" }, [rows[0]]),
    );
    expect(single[0]).toContain("(1 child)");
  });
});

describe("assembleReport — ONE order, decided on assembly", () => {
  const row = (
    id: string,
    status: string,
    block: ChildAggregateRow["block"] = null,
  ): ChildAggregateRow => ({
    id,
    title: id,
    status,
    verdict: "none",
    block,
    note: block ? null : "no comments yet — the child has not reported",
  });

  it("puts what waits on a human first, then id — never the store's order", () => {
    // Deliberately scrambled, and NOT sorted by id (aggblock > aggquiet > aggrev
    // alphabetically): an id-only sort would pass this by accident, a
    // store-order passthrough would fail it.
    const report = assembleReport({ id: "p", title: "P" }, [
      row("aggquiet", "todo"),
      row("aggblock", "in-progress"),
      row("aggrev", "review"),
      row("aggdone", "done"),
      row("aggbacklog", "backlog"),
    ]);
    expect(report.children.map((c) => c.id)).toEqual([
      "aggrev",
      "aggblock",
      "aggquiet",
      "aggbacklog",
      "aggdone",
    ]);
  });

  it("sorts an unknown status after every named one, by id", () => {
    const report = assembleReport({ id: "p", title: "P" }, [
      row("zzz", "blocked"),
      row("aaa", "review"),
      row("yyy", "weird"),
    ]);
    expect(report.children.map((c) => c.id)).toEqual(["aaa", "yyy", "zzz"]);
  });

  it("counts from the ordered rows and never mutates the caller's array", () => {
    const input = [row("b", "todo", DONE_BLOCK), row("a", "review")];
    const report = assembleReport({ id: "p", title: "P" }, input);
    expect(report.withResultBlock).toBe(1);
    expect(report.withoutResultBlock).toBe(1);
    expect(input.map((r) => r.id)).toEqual(["b", "a"]);
  });

  it("buildAggregateReport turns records into rows through the same assembly", () => {
    const report = buildAggregateReport({ id: "p", title: "P" }, [
      {
        id: "child0002",
        title: "Two",
        status: "todo",
        comments: [],
      },
      {
        id: "child0001",
        title: "One",
        status: "review",
        verified: true,
        comments: [comment(withBlock(DONE_BLOCK))],
      },
    ]);
    expect(report.children.map((c) => c.id)).toEqual(["child0001", "child0002"]);
    expect(report.withResultBlock).toBe(1);
    expect(report.children[0].block).toEqual(DONE_BLOCK);
    expect(report.children[1].note).toContain("no comments yet");
  });
});
