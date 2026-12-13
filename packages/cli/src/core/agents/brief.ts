/**
 * The session-start brief (P5-1) — the board's instructions plus THIS agent's
 * ticket briefs, in ONE labelled block with each part naming its source.
 *
 * THE PROBLEM THIS ANSWERS, in the epic's own words: a fresh agent is useful
 * only if it knows what this board is, who its front door is, and what the
 * conventions are — and until now that arrived as whatever the session happened
 * to inherit, or as a human pasting instructions. So the board keeps a BRIEF
 * (authored and edited on the board, stored with the board's agent data) and the
 * attach injects it once, at session start.
 *
 * THREE RULES, each one a bug this file would otherwise ship:
 *
 *  1. **An artifact, not a message.** The brief is stored on the board and READ
 *     by whoever starts; it has no recipient, no queue and no delivery. The
 *     durable channel between agents stays the TICKET (ADR-0008 item 7) — which
 *     is why the second half of this module reads a ticket's own `## Brief`
 *     section rather than accepting one.
 *  2. **Missing is silent.** No brief ⇒ nothing injected: no heading, no
 *     "no brief set" placeholder, no refusal. A session start that printed a
 *     placeholder would teach every model on the board to ignore the block.
 *  3. **Every line is traceable.** A worker that reads a confusing instruction
 *     must be able to tell WHERE it came from — the board's brief or one
 *     ticket's `## Brief` — so each block is labelled with its source. The
 *     ticket half carries the ticket id, because "some ticket said so" is not
 *     traceable and "t-abc said so" is.
 *
 * IDEMPOTENCY lives in the shape of this module: it COMPOSES a string from
 * current state and stamps it "printed once at session start". Nothing is
 * appended to a file and nothing is written back to the board, so a resumed
 * session cannot stack copies — there is nowhere for a copy to accumulate. The
 * only way to get three copies would be to write into a document (which is what
 * `withBriefSection` does for a ticket, replacing in place for the same reason).
 */
import type { BoardBrief } from "@vibeflow-tools/shared";
import { briefSection } from "./assignments.js";

/** Where a block's instructions came from — the label a worker reads. */
export type BriefSource = "board" | "ticket";

export interface BriefBlock {
  source: BriefSource;
  /** One line naming the kind AND the concrete origin. */
  label: string;
  text: string;
  /** Set on ticket blocks so the text can be traced back to one ticket. */
  ticketId?: string;
}

/**
 * How many ticket briefs ride along. The board's own brief is always included;
 * ticket briefs are capped because a session start must stay readable — an
 * agent with thirty open tickets would otherwise print thirty briefs and the
 * block itself would become the noise it exists to remove. The overflow is
 * NAMED (never silently dropped): the remaining ids are listed with the command
 * that reads them.
 */
export const MAX_TICKET_BRIEFS = 3;

/**
 * The board's brief, labelled with the file it was read from.
 *
 * The file is named, not described: "this board's brief" is unfalsifiable, while
 * `.vibeflow/agents.json` is a place a human can open and fix.
 */
export function boardBriefBlock(brief: BoardBrief | null | undefined): BriefBlock | null {
  const text = brief?.text?.trim();
  if (!text) return null;
  return {
    source: "board",
    label: "BOARD BRIEF · from this board's .vibeflow/agents.json",
    text,
  };
}

/** One ticket's `## Brief`, labelled with the ticket it came from. */
export function ticketBriefBlock(task: {
  id: string;
  title?: string;
  description?: string;
}): BriefBlock | null {
  const text = briefSection(task.description);
  if (text === null) return null;
  const title = task.title?.trim();
  return {
    source: "ticket",
    label:
      `TICKET BRIEF ${task.id}` +
      (title ? ` "${title}"` : "") +
      " · from that ticket's own ## Brief section",
    text,
    ticketId: task.id,
  };
}

export interface SessionBriefInput {
  /** The board's brief, already read (null when the board has none). */
  brief: BoardBrief | null;
  /**
   * The tickets whose briefs ride along — the caller decides WHOSE (this
   * agent's assigned, unfinished work) because that is board policy, not
   * rendering.
   */
  tickets?: Array<{ id: string; title?: string; description?: string }>;
  /** Injectable for a deterministic test of the overflow line. */
  maxTickets?: number;
}

export interface SessionBrief {
  blocks: BriefBlock[];
  /** Overflow ticket ids, when more had a brief than the cap allows. */
  omitted: string[];
  /** The ONE block to inject. EMPTY STRING when the board has nothing to say. */
  text: string;
}

/**
 * Compose the block. PURE, so the wording is a red test rather than a habit, and
 * so "what gets injected" can be asserted without a file, a socket or a project.
 */
export function sessionBrief(input: SessionBriefInput): SessionBrief {
  const blocks: BriefBlock[] = [];
  const board = boardBriefBlock(input.brief);
  if (board !== null) blocks.push(board);

  const cap = input.maxTickets ?? MAX_TICKET_BRIEFS;
  const omitted: string[] = [];
  let included = 0;
  for (const task of input.tickets ?? []) {
    const block = ticketBriefBlock(task);
    if (block === null) continue;
    if (included >= cap) {
      omitted.push(task.id);
      continue;
    }
    blocks.push(block);
    included += 1;
  }

  return { blocks, omitted, text: renderSessionBrief(blocks, omitted) };
}

/**
 * Render blocks as the ONE injected block, or "" when there are none.
 *
 * The wrapper line states the count and that it is a session-start snapshot:
 * a worker that sees it later (scrollback, a pasted transcript) can tell it is
 * context from the start of the session and not a message that just arrived.
 */
export function renderSessionBrief(blocks: BriefBlock[], omitted: string[] = []): string {
  if (blocks.length === 0) return "";
  const parts: string[] = [
    `── vibeflow session brief · ${blocks.length} source${blocks.length === 1 ? "" : "s"} · printed once at session start ──`,
  ];
  for (const block of blocks) {
    parts.push(`\n${block.label}`);
    parts.push(block.text);
  }
  if (omitted.length > 0) {
    parts.push(
      `\n${omitted.length} more ticket brief${omitted.length === 1 ? "" : "s"} not shown: ` +
        `${omitted.join(", ")} — read one with \`vibeflow tasks --get <id>\`.`,
    );
  }
  parts.push("── end of vibeflow session brief ──");
  return parts.join("\n");
}
