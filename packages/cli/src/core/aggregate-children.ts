/**
 * AGGREGATE — "what came back from the children", in one act (workflow §12.1
 * stage 8 + stage 10, §12.2; ticket wac9e6v3y1fdffb96em0m8kp).
 *
 * §12.1 stage 6 tells the orchestrator to read each `review` child's result
 * block; stage 10 tells it to answer the human in ≤5 lines. Those two sentences
 * had no implementation, so "what is happening?" meant opening tickets one by
 * one — and a claim of success was checked against prose.
 *
 * This module is the READ: one line per child carrying the four things the loop
 * needs — id, status, verdict, and the `changed[]` summary from the child's
 * result block — plus an honest sentence when the child has no block yet.
 *
 * PURE, by design: the CLI does the reads (`getTask` for the parent, `getTask`
 * per child) and hands plain records here. Nothing is written, nothing is
 * stored, no queue exists — the BOARD is the state, exactly as §12.2 requires.
 * The block is parsed by the SAME reader the submit path warns with
 * (`@vibeflow-tools/shared` `parseResultBlock`), so the two cannot drift.
 *
 * ONE REPORT, TWO RENDERINGS. `assembleReport` is the only place a report is
 * built, and it also decides the order (`inReportOrder`). The text form
 * (`renderAggregate`) and `--json` (the report object itself) both print that
 * ONE array, so the two forms cannot answer the same question differently.
 * They did: each rendering read the store on its own, and the text path sorted
 * what the JSON path did not (`tests/unit/tasks-aggregate.test.ts` pins it).
 */
import { parseResultBlock, type TaskResultBlock } from "@vibeflow-tools/shared";
import type { Task } from "./types.js";

/** The board's verdict, from the tri-state `verified` field. */
export type BoardVerdict = "pass" | "fail" | "none";

export interface ChildAggregateRow {
  id: string;
  title: string;
  status: string;
  /** The board's own verdict — the badge a human sees on the ticket. */
  verdict: BoardVerdict;
  /** The child's most recent parseable result block, or null. */
  block: TaskResultBlock | null;
  /** Why there is no block, when there is none. null when there is one. */
  note: string | null;
}

export interface AggregateReport {
  parent: { id: string; title: string };
  children: ChildAggregateRow[];
  withResultBlock: number;
  withoutResultBlock: number;
}

/** `verified: true` → pass, `false` → fail, absent → none (no badge). */
export function boardVerdict(task: Pick<Task, "verified">): BoardVerdict {
  if (task.verified === true) return "pass";
  if (task.verified === false) return "fail";
  return "none";
}

/** Comments are the artifact; a soft-deleted or system trace is not a submit. */
function readableComments(
  task: Pick<Task, "comments">,
): Array<{ text: string; createdAt: string }> {
  return (task.comments ?? []).filter(
    (comment) =>
      comment.deleted !== true &&
      comment.type !== "system" &&
      typeof comment.text === "string",
  );
}

/**
 * The child's result: its MOST RECENT parseable block, or the reason there is
 * none.
 *
 * Newest-first is the only rule that survives a follow-up comment: a worker
 * that submits with a block and then answers a question has not un-submitted,
 * and the block it wrote is still the result. When NO comment parses, the
 * newest comment's problem is the note — a malformed block says so by name
 * instead of reading as "never submitted".
 */
export function aggregateChild(
  task: Pick<Task, "id" | "title" | "status" | "verified" | "comments">,
): ChildAggregateRow {
  const verdict = boardVerdict(task);
  const comments = readableComments(task).slice().reverse();

  for (const comment of comments) {
    const parsed = parseResultBlock(comment.text);
    if (parsed.ok) {
      return {
        id: task.id,
        title: task.title,
        status: task.status,
        verdict,
        block: parsed.block,
        note: null,
      };
    }
  }

  const newestProblem =
    comments.length > 0 ? parseResultBlock(comments[0].text) : null;
  const note =
    comments.length === 0
      ? "no comments yet — the child has not reported"
      : newestProblem && !newestProblem.ok
        ? newestProblem.message
        : "no result block in any comment";

  return {
    id: task.id,
    title: task.title,
    status: task.status,
    verdict,
    block: null,
    note,
  };
}

const MAX_CHANGED_LISTED = 3;

/** One-line `changed[]` summary: up to three paths, then "+N more". */
export function summarizeChanged(changed: string[]): string {
  if (changed.length === 0) return "(no paths)";
  const shown = changed.slice(0, MAX_CHANGED_LISTED);
  const rest = changed.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} +${rest} more` : shown.join(", ");
}

/** A sentence stays on ONE line, whatever the worker typed. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * One line per child. The shape is pinned by
 * `tests/unit/aggregate-children.test.ts` — an orchestrator reads this and
 * nothing else, so drift here is drift in the answer.
 */
export function renderChildLine(row: ChildAggregateRow): string {
  const parts: string[] = [];

  if (row.block) {
    parts.push(`changed: ${summarizeChanged(row.block.changed)}`);
    // `done` is shown only when it is FALSE: a review child with done=true is
    // the expected case, and printing it on every line buries the exceptions.
    if (!row.block.done) parts.push("done=false");
    // The block's own verdict is shown when it does NOT match the board's
    // badge — that disagreement is exactly the "claim contradicts evidence"
    // case the aggregate exists to surface. "cannot" is the block's spelling
    // of the board's "none" (no badge), so it is not a disagreement.
    const blockVerdict =
      row.block.verify === "cannot" ? "none" : row.block.verify;
    if (blockVerdict !== null && blockVerdict !== row.verdict) {
      parts.push(`result-verify=${row.block.verify} (board: ${row.verdict})`);
    }
    if (row.block.blocked) {
      parts.push(`blocked: "${oneLine(row.block.blocked)}"`);
    }
  } else {
    parts.push(`NO RESULT BLOCK YET — ${oneLine(row.note ?? "no result block")}`);
  }

  return `  ${row.id}  ${row.status.padEnd(11)} verdict=${row.verdict.padEnd(5)} ${parts.join("   ")}`;
}

/** Human answer: a header, one line per child, and the honest count. */
export function renderAggregate(report: AggregateReport): string[] {
  const { parent, children } = report;
  if (children.length === 0) {
    return [`${parent.id} — ${parent.title}: no children — nothing to aggregate.`];
  }
  const lines = [
    `${parent.id} — ${parent.title} (${children.length} child${children.length === 1 ? "" : "ren"})`,
    ...children.map(renderChildLine),
    `${report.withResultBlock} with a result block · ${report.withoutResultBlock} without`,
  ];
  return lines;
}

/**
 * ONE ORDER, decided HERE and nowhere else.
 *
 * The store's order is not a contract: a local board lists files in directory
 * order, a hosted board lists in server order, and a filtered read differs
 * again. A report whose order follows the store is a report whose order
 * changes under the reader. Worse, when the two renderings each read the
 * store (the bug this module replaced), the human text and `--json` could
 * print the SAME children in DIFFERENT orders — two answers to one question.
 *
 * So rows are ordered once, on assembly, and every renderer prints
 * `report.children` as given. Renderers never sort; a renderer that sorts is
 * the drift this guards against.
 *
 * The order is what waits on a human FIRST: `review` is the only status an
 * orchestrator must ACT on (accept / redo), `in-progress` is running,
 * `todo`/`backlog` have not started, `done` is history. Within a status, by
 * id — stable and backend-independent. A status-first order is also what
 * makes the "one report, two renderings" test able to BITE: an id-only sort
 * is indistinguishable from a store that lists its files by name.
 */
const REPORT_STATUS_RANK: Record<string, number> = {
  review: 0,
  "in-progress": 1,
  todo: 2,
  backlog: 3,
  done: 4,
};

/** A status the vocabulary does not name sorts after every named one. */
const UNKNOWN_STATUS_RANK = Object.keys(REPORT_STATUS_RANK).length;

function inReportOrder(rows: ChildAggregateRow[]): ChildAggregateRow[] {
  const rank = (status: string): number =>
    REPORT_STATUS_RANK[status] ?? UNKNOWN_STATUS_RANK;
  return rows.slice().sort((a, b) => {
    const byStatus = rank(a.status) - rank(b.status);
    if (byStatus !== 0) return byStatus;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Assemble the report from the parent + the rows already resolved. */
export function assembleReport(
  parent: Pick<Task, "id" | "title">,
  rows: ChildAggregateRow[],
): AggregateReport {
  const children = inReportOrder(rows);
  return {
    parent: { id: parent.id, title: parent.title },
    children,
    withResultBlock: children.filter((row) => row.block !== null).length,
    withoutResultBlock: children.filter((row) => row.block === null).length,
  };
}

/** Assemble the report from the parent + its resolved child records. */
export function buildAggregateReport(
  parent: Pick<Task, "id" | "title">,
  children: Array<
    Pick<Task, "id" | "title" | "status" | "verified" | "comments">
  >,
): AggregateReport {
  return assembleReport(parent, children.map(aggregateChild));
}
