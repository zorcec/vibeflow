/**
 * THE SHAPE OF A DECOMPOSED CHILD IS CHECKABLE (workflow §12.1 stage 4;
 * ticket ovji0sfj2lslkhsldjurh8qc).
 *
 * Stage 4 promises that every child an orchestrator creates is a child of the
 * epic, assigned, `todo`, and carries an outcome, its constraints, its
 * acceptance and the evidence shape expected back. Before this ticket that was
 * prose in a skill: `delegate_task` wrote a `## Brief` onto a ticket that
 * already existed, and nothing created the child or guaranteed the rest.
 *
 * These tests pin the DECISION, one refusal at a time, because the point is that
 * a child which would break the promise cannot be created — a green test for
 * "the good case works" alone would pass on a checker that never refuses.
 * The behavioural proof that the CLI refuses (and writes nothing) is
 * `tests/e2e/tasks-add-decompose.test.ts`.
 */
import { describe, expect, it } from "vitest";
import {
  DECOMPOSE_HEADINGS,
  checkDecomposedChild,
  missingDecomposeHeadings,
  type DecomposedChildDraft,
} from "../../src/core/agents/decompose.js";

const BODY = [
  "## Outcome",
  "The worker ships the thing.",
  "",
  "## Constraints",
  "public repo only; ADR-0008.",
  "",
  "## Acceptance",
  "`pnpm test` green on the touched suites.",
  "",
  "## Evidence",
  "the failing test first, then the passing one, plus the command output.",
].join("\n");

/** A draft that keeps every part of the promise. */
function goodDraft(over: Partial<DecomposedChildDraft> = {}): DecomposedChildDraft {
  return {
    parentId: "epic1234",
    assignee: "ada",
    status: "todo",
    description: BODY,
    ...over,
  };
}

const ROSTER = ["ada", "bo"];

describe("a decomposed child keeps the promise", () => {
  it("the full shape is accepted", () => {
    expect(checkDecomposedChild(goodDraft(), ROSTER)).toBeNull();
  });

  it("the assignee matches the way the registry matches a name", () => {
    // The registry's key is trimmed, whitespace-collapsed, lowercased — so
    // `  ADA ` and `ada` are ONE agent, and the checker must not disagree.
    expect(checkDecomposedChild(goodDraft({ assignee: "  ADA " }), ROSTER)).toBeNull();
  });

  it("the required set is the workflow's own list, pinned literally", () => {
    // The per-heading loop below iterates the constant it is defending, so it
    // CANNOT catch a heading removed from the list — it would agree with itself.
    // This pins the set: dropping `## Evidence` here is how a child ships with
    // nothing to prove. (`## Size` is deliberately absent — the workflow lists
    // "size", but whether it is a section or a field is PROVISIONAL on the
    // ticket.)
    expect([...DECOMPOSE_HEADINGS]).toEqual([
      "## Outcome",
      "## Constraints",
      "## Acceptance",
      "## Evidence",
    ]);
  });

  it("every required heading is detected on its own line", () => {
    expect(missingDecomposeHeadings(BODY)).toEqual([]);
    expect(missingDecomposeHeadings(undefined)).toEqual([...DECOMPOSE_HEADINGS]);
  });
});

describe("every way the shape can be broken has its own name", () => {
  it("no epic → DECOMPOSE_NO_PARENT", () => {
    const refusal = checkDecomposedChild(goodDraft({ parentId: undefined }), ROSTER);
    expect(refusal?.code).toBe("DECOMPOSE_NO_PARENT");
    expect(refusal?.message).toContain("epic");
    // The way forward is a flag, not advice to "think about the structure".
    expect(refusal?.suggestion).toContain("--parent");
  });

  it("no owner → DECOMPOSE_NO_ASSIGNEE", () => {
    const refusal = checkDecomposedChild(goodDraft({ assignee: "   " }), ROSTER);
    expect(refusal?.code).toBe("DECOMPOSE_NO_ASSIGNEE");
    expect(refusal?.suggestion).toContain("--assignee");
  });

  it("an owner this board does not have → DECOMPOSE_UNKNOWN_ASSIGNEE, naming the roster", () => {
    const refusal = checkDecomposedChild(goodDraft({ assignee: "ghost" }), ROSTER);
    expect(refusal?.code).toBe("DECOMPOSE_UNKNOWN_ASSIGNEE");
    // The refusal is only actionable if it lists what IS assignable.
    expect(refusal?.suggestion).toContain("ada, bo");
    expect(refusal?.message).toContain("ghost");
  });

  it("an empty board says so instead of printing an empty list", () => {
    const refusal = checkDecomposedChild(goodDraft({ assignee: "ghost" }), []);
    expect(refusal?.code).toBe("DECOMPOSE_UNKNOWN_ASSIGNEE");
    expect(refusal?.suggestion).toContain("vibeflow agents add --name");
    expect(refusal?.suggestion).not.toContain("Registered on this board: .");
  });

  it("a status the orchestrator cannot set → DECOMPOSE_NOT_TODO", () => {
    for (const status of ["in-progress", "review", "backlog", "done"]) {
      const refusal = checkDecomposedChild(goodDraft({ status }), ROSTER);
      expect(refusal?.code, status).toBe("DECOMPOSE_NOT_TODO");
      // Claiming is the assignee's act — the refusal says whose act it is.
      expect(refusal?.message).toContain("claim");
    }
  });

  it("a body with nothing to prove → DECOMPOSE_MISSING_SECTIONS, naming what is missing", () => {
    const refusal = checkDecomposedChild(goodDraft({ description: "just do it" }), ROSTER);
    expect(refusal?.code).toBe("DECOMPOSE_MISSING_SECTIONS");
    for (const heading of DECOMPOSE_HEADINGS) {
      expect(refusal?.message).toContain(heading);
    }
  });

  it("EACH heading alone is enough to refuse, and only it is named", () => {
    // The loop is the point: a checker that forgot one heading would report
    // "nothing missing" for a child with no ## Evidence at all.
    for (const heading of DECOMPOSE_HEADINGS) {
      const without = BODY.split("\n")
        .filter((line) => line.trimEnd() !== heading)
        .join("\n");
      const refusal = checkDecomposedChild(goodDraft({ description: without }), ROSTER);
      expect(refusal?.code, heading).toBe("DECOMPOSE_MISSING_SECTIONS");
      expect(refusal?.message, heading).toContain(heading);
      for (const other of DECOMPOSE_HEADINGS) {
        if (other === heading) continue;
        expect(refusal?.message, `${heading} refused ${other} too`).not.toContain(other);
      }
    }
  });

  it("a heading mentioned mid-sentence is prose ABOUT the shape, not the shape", () => {
    // The `## Brief` reader is line-anchored for the same reason; a mention
    // that counted would let a one-line ticket claim to carry evidence.
    const prose = BODY.replace("## Evidence", "the ## Evidence section is below");
    const refusal = checkDecomposedChild(goodDraft({ description: prose }), ROSTER);
    expect(refusal?.code).toBe("DECOMPOSE_MISSING_SECTIONS");
    expect(refusal?.message).toContain("## Evidence");
  });
});

describe("the first thing wrong is the one reported", () => {
  it("an unparented, unassigned child reports the epic first", () => {
    // A five-line checklist on a create somebody retried three times is how a
    // refusal stops being read — so the order is deliberate and pinned.
    const refusal = checkDecomposedChild(
      { parentId: "", assignee: "", status: "in-progress", description: "" },
      ROSTER,
    );
    expect(refusal?.code).toBe("DECOMPOSE_NO_PARENT");
  });

  it("with an epic and an owner, the status is reported before the body", () => {
    const refusal = checkDecomposedChild(
      { parentId: "epic1234", assignee: "ada", status: "review", description: "" },
      ROSTER,
    );
    expect(refusal?.code).toBe("DECOMPOSE_NOT_TODO");
  });
});
