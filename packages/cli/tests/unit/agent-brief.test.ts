/**
 * The board brief (P5-1) — an ARTIFACT on the board, injected at session start.
 *
 * WHAT THIS SUITE PINS, and why each one earns a test:
 *  1. **The store is the board's agent file**, in place: setting twice leaves one
 *     copy, and the brief SURVIVES every row write (an `agents add` that rebuilt
 *     the document would silently delete authored instructions — the bug this
 *     suite exists to make impossible).
 *  2. **Missing is silent and harmless.** No brief ⇒ `null` from the reader, ""
 *     from the composer, no file created by a clear, no refusal anywhere.
 *  3. **Unreadable is loud to the caller and optional to the session.** A
 *     malformed `brief` throws (so a writer cannot replace it with nothing),
 *     while the attach path treats that throw as "inject nothing".
 *  4. **Every block names its SOURCE**, so a confusing instruction is traceable
 *     to the board's brief or to one ticket's `## Brief` — never a mystery.
 *  5. **`briefSection` is the inverse of `withBriefSection`** — the reader and
 *     the writer of the same section cannot disagree about where it ends.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAgent,
  agentsPath,
  clearBoardBrief,
  findAgentByName,
  promoteAgent,
  readBoardBrief,
  removeAgent,
  setBoardBrief,
  updateAgent,
} from "../../src/core/agents/registry.js";
import { briefSection, withBriefSection } from "../../src/core/agents/assignments.js";
import {
  MAX_TICKET_BRIEFS,
  boardBriefBlock,
  renderSessionBrief,
  sessionBrief,
  ticketBriefBlock,
} from "../../src/core/agents/brief.js";

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vf-brief-"));
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

const raw = (): Record<string, unknown> =>
  JSON.parse(readFileSync(agentsPath(projectDir), "utf8")) as Record<string, unknown>;

describe("the board brief — the store", () => {
  it("round-trips text and a timestamp", () => {
    const written = setBoardBrief(projectDir, "  What this board is.\n\nThe front door is Ada.\n", () =>
      new Date("2026-12-12T10:00:00.000Z"),
    );
    expect(written).toEqual({
      text: "What this board is.\n\nThe front door is Ada.",
      updatedAt: "2026-12-12T10:00:00.000Z",
    });
    expect(readBoardBrief(projectDir)).toEqual(written);
  });

  it("replaces IN PLACE — a second set is one brief, not two", () => {
    setBoardBrief(projectDir, "first version");
    setBoardBrief(projectDir, "second version");
    const stored = raw() as { brief?: { text: string } };
    expect(stored.brief?.text).toBe("second version");
    // The file itself holds one copy: a session start that re-reads it can never
    // print a stack of older briefs.
    expect(readFileSync(agentsPath(projectDir), "utf8")).not.toContain("first version");
  });

  it("a missing brief is null — not an empty string, not a placeholder", () => {
    expect(readBoardBrief(projectDir)).toBeNull();
    // No file was created by merely reading.
    expect(existsSync(agentsPath(projectDir))).toBe(false);
  });

  it("an empty/whitespace brief is REFUSED, and clearing is its own act", () => {
    expect(() => setBoardBrief(projectDir, "")).toThrow(/needs some text/);
    expect(() => setBoardBrief(projectDir, "  \n\t ")).toThrow(/needs some text/);
    expect(readBoardBrief(projectDir)).toBeNull();
  });

  it("clear removes the key, and clearing nothing writes nothing", () => {
    // A board that never had a brief: --clear must leave no trace at all.
    expect(clearBoardBrief(projectDir)).toBe(false);
    expect(existsSync(agentsPath(projectDir))).toBe(false);

    setBoardBrief(projectDir, "temporary");
    expect(clearBoardBrief(projectDir)).toBe(true);
    expect(readBoardBrief(projectDir)).toBeNull();
    expect("brief" in raw()).toBe(false);
  });

  it("SURVIVES every row write — add, update, promote, remove", () => {
    // The failure this pins: a registry writer that rebuilds `{version, agents}`
    // drops the board-level field, and authored instructions disappear the first
    // time anybody adds an agent.
    setBoardBrief(projectDir, "Standing conventions.");
    const ada = addAgent(projectDir, { name: "Ada" });
    expect(readBoardBrief(projectDir)?.text).toBe("Standing conventions.");

    addAgent(projectDir, { name: "Bo" });
    expect(readBoardBrief(projectDir)?.text).toBe("Standing conventions.");

    updateAgent(projectDir, ada.id, { notify: false });
    expect(readBoardBrief(projectDir)?.text).toBe("Standing conventions.");

    const bo = findAgentByName(projectDir, "Bo");
    if (!bo) throw new Error("expected Bo");
    promoteAgent(projectDir, bo.id);
    expect(readBoardBrief(projectDir)?.text).toBe("Standing conventions.");

    removeAgent(projectDir, "Ada");
    expect(readBoardBrief(projectDir)?.text).toBe("Standing conventions.");
  });

  it("a malformed brief THROWS rather than reading as instructions", () => {
    addAgent(projectDir, { name: "Ada" });
    const doc = raw();
    writeFileSync(agentsPath(projectDir), JSON.stringify({ ...doc, brief: { text: 42 } }), "utf8");
    expect(() => readBoardBrief(projectDir)).toThrow(/brief/);

    writeFileSync(agentsPath(projectDir), JSON.stringify({ ...doc, brief: "just a string" }), "utf8");
    expect(() => readBoardBrief(projectDir)).toThrow(/not an object/);
  });
});

describe("briefSection — the ticket-side reader", () => {
  it("is the inverse of withBriefSection", () => {
    const withBrief = withBriefSection("Intro paragraph.\n\n## Evidence\n\nproof", "Only the v0 route.");
    expect(briefSection(withBrief)).toBe("Only the v0 route.");
    expect(withBriefSection(undefined, "scope")).toBe("## Brief\n\nscope");
    expect(briefSection("## Brief\n\nscope")).toBe("scope");
  });

  it("returns null for a ticket with no brief, and for an empty one", () => {
    expect(briefSection(undefined)).toBeNull();
    expect(briefSection("")).toBeNull();
    expect(briefSection("Just a description.")).toBeNull();
    expect(briefSection("## Brief\n\n   \n")).toBeNull();
  });

  it("stops at the next top-level heading", () => {
    expect(briefSection("## Brief\n\nscope\n\n## Evidence\n\nproof")).toBe("scope");
  });

  it("only recognises the heading on its own line — prose about a brief is not one", () => {
    expect(briefSection("we should add a ## Brief section later")).toBeNull();
  });

  it("re-reading after a rewrite yields the NEW scope, never both", () => {
    const once = withBriefSection(undefined, "first");
    const twice = withBriefSection(once, "second");
    expect(briefSection(twice)).toBe("second");
    expect(twice.match(/## Brief/g)).toHaveLength(1);
  });
});

describe("sessionBrief — ONE labelled block, every line traceable", () => {
  const board = { text: "Board conventions.", updatedAt: "2026-12-12T00:00:00.000Z" };
  const ticket = {
    id: "t-1",
    title: "Fix the resolver",
    description: "Context.\n\n## Brief\n\nOnly core/agents.",
  };

  it("nothing to say is the EMPTY STRING — no heading, no placeholder", () => {
    expect(sessionBrief({ brief: null })).toEqual({ blocks: [], omitted: [], text: "" });
    expect(sessionBrief({ brief: null, tickets: [{ id: "t-2", description: "no brief here" }] })).toEqual({
      blocks: [],
      omitted: [],
      text: "",
    });
    expect(renderSessionBrief([])).toBe("");
  });

  it("labels the board block with the FILE it came from", () => {
    const out = sessionBrief({ brief: board });
    expect(out.blocks).toHaveLength(1);
    expect(out.text).toContain("BOARD BRIEF · from this board's .vibeflow/agents.json");
    expect(out.text).toContain("Board conventions.");
    expect(out.text).toContain("printed once at session start");
  });

  it("labels a ticket block with the TICKET it came from", () => {
    const block = ticketBriefBlock(ticket);
    expect(block?.source).toBe("ticket");
    expect(block?.ticketId).toBe("t-1");
    expect(block?.label).toContain('TICKET BRIEF t-1 "Fix the resolver"');
    expect(block?.label).toContain("that ticket's own ## Brief section");
    expect(block?.text).toBe("Only core/agents.");
  });

  it("BOTH sources are visible, each labelled — the whole point of the ticket", () => {
    const out = sessionBrief({ brief: board, tickets: [ticket] });
    expect(out.blocks.map((b) => b.source)).toEqual(["board", "ticket"]);
    expect(out.text.indexOf("BOARD BRIEF")).toBeLessThan(out.text.indexOf("TICKET BRIEF"));
    expect(out.text).toContain("Board conventions.");
    expect(out.text).toContain("Only core/agents.");
  });

  it("caps ticket briefs and NAMES the overflow instead of dropping it silently", () => {
    const tickets = Array.from({ length: MAX_TICKET_BRIEFS + 2 }, (_, i) => ({
      id: `t-${i}`,
      title: `Ticket ${i}`,
      description: `## Brief\n\nscope ${i}`,
    }));
    const out = sessionBrief({ brief: null, tickets });
    expect(out.blocks).toHaveLength(MAX_TICKET_BRIEFS);
    expect(out.omitted).toEqual([`t-${MAX_TICKET_BRIEFS}`, `t-${MAX_TICKET_BRIEFS + 1}`]);
    expect(out.text).toContain("2 more ticket briefs not shown: t-3, t-4");
    expect(out.text).toContain("vibeflow tasks --get <id>");
  });

  it("a board brief alone is not an error and carries no ticket noise", () => {
    expect(boardBriefBlock(null)).toBeNull();
    expect(boardBriefBlock({ text: "   ", updatedAt: "" })).toBeNull();
    const out = sessionBrief({ brief: board, tickets: [] });
    expect(out.text).not.toContain("TICKET BRIEF");
  });

  it("is deterministic — the same board state renders byte-identical text", () => {
    const a = sessionBrief({ brief: board, tickets: [ticket] });
    const b = sessionBrief({ brief: board, tickets: [ticket] });
    expect(a.text).toBe(b.text);
  });
});
