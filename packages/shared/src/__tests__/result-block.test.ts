/**
 * THE RESULT BLOCK READER (workflow §12.1 stage 7 → stage 8; ticket
 * veauupz25n3gg0iyrpw0095m).
 *
 * The block used to be a sentence in a skill: `{done, changed[], blocked,
 * verify}`, required by §12.1 and read by nothing. These tests pin the reader
 * the CLI submit path and `tasks --aggregate` share, one case per question it
 * has to answer:
 *
 *   PRESENT           → parsed, values trimmed, `changed[]` usable as a summary
 *   ABSENT            → RESULT_BLOCK_MISSING (and the message carries the shape)
 *   MALFORMED         → RESULT_BLOCK_MALFORMED naming the exact broken field
 *   BLOCKED-NONEMPTY  → accepted, and the sentence survives
 *
 * Plus the two judgement calls the reader makes: the LAST usable block wins
 * (reports quote the shape before writing their own), and a truncated block is
 * MALFORMED rather than MISSING (the worker DID write one).
 */
import { describe, expect, it } from "vitest";
import {
  parseResultBlock,
  RESULT_BLOCK_SHAPE,
  type TaskResultBlock,
} from "../result-block.js";

const fence = (value: unknown): string =>
  ["```json", JSON.stringify(value, null, 2), "```"].join("\n");

const GOOD: TaskResultBlock = {
  done: true,
  changed: ["packages/cli/src/index.ts"],
  blocked: null,
  verify: "pass",
};

describe("parseResultBlock — present", () => {
  it("reads the block out of a report and keeps every field", () => {
    const comment = [
      "**Done.** Extra context above the block is fine — prose is the story,",
      "the block is the summary.",
      "",
      fence(GOOD),
      "",
      "Trailing prose is fine too.",
    ].join("\n");

    const result = parseResultBlock(comment);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block).toEqual(GOOD);
  });

  it("tolerates a bare fence and an uppercase info string", () => {
    for (const opener of ["```", "```JSON"]) {
      const comment = [opener, JSON.stringify(GOOD), "```"].join("\n");
      const result = parseResultBlock(comment);
      expect(result.ok, opener).toBe(true);
      if (result.ok) expect(result.block.done).toBe(true);
    }
  });

  it("takes the LAST usable block — a report may quote the shape first", () => {
    const comment = [
      "First, the shape I was asked for:",
      fence(GOOD),
      "",
      "What actually came back:",
      fence({
        done: false,
        changed: [],
        blocked: null,
        verify: "fail",
      }),
    ].join("\n");

    const result = parseResultBlock(comment);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.done).toBe(false);
    expect(result.block.verify).toBe("fail");
  });

  it("ignores a fenced block that is not the result block (a config, a log)", () => {
    const comment = [
      "```json",
      '{"name": "vibeflow", "private": true}',
      "```",
      "",
      fence(GOOD),
    ].join("\n");
    const result = parseResultBlock(comment);
    expect(result.ok).toBe(true);
  });

  it("accepts verify: null — a Research task has no UI to verify", () => {
    const result = parseResultBlock(
      fence({ done: true, changed: ["docs/report.md"], blocked: null, verify: null }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.block.verify).toBeNull();
  });

  it("trims each changed path and the blocked sentence", () => {
    const result = parseResultBlock(
      fence({
        done: true,
        changed: ["  a.ts ", "b/c.ts"],
        blocked: null,
        verify: "cannot",
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.changed).toEqual(["a.ts", "b/c.ts"]);
  });
});

describe("parseResultBlock — absent", () => {
  it("reports MISSING for prose with no fence, and names the shape", () => {
    const result = parseResultBlock(
      "**Done.** Changed index.ts, tests green. See commit abc1234.",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MISSING");
    expect(result.message).toContain("No result block");
    expect(result.message).toContain(RESULT_BLOCK_SHAPE);
  });

  it("reports MISSING for a fence that is not JSON at all", () => {
    const result = parseResultBlock(["```", "npm test -> 2042 passed", "```"].join("\n"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MISSING");
  });

  it("reports MISSING for an empty comment", () => {
    const result = parseResultBlock("");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MISSING");
  });
});

describe("parseResultBlock — malformed", () => {
  it("names a missing field", () => {
    const result = parseResultBlock(
      fence({ done: true, changed: [], blocked: null }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MALFORMED");
    expect(result.message).toContain("`verify` is missing");
    expect(result.message).toContain(RESULT_BLOCK_SHAPE);
  });

  it("refuses a changed value that is not an array (the summary would be a lie)", () => {
    const result = parseResultBlock(
      fence({ done: true, changed: "packages/cli/src/index.ts", blocked: null, verify: "pass" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MALFORMED");
    expect(result.message).toContain("`changed` must be an array");
  });

  it("refuses a non-string entry inside changed", () => {
    const result = parseResultBlock(
      fence({ done: true, changed: ["a.ts", 42], blocked: null, verify: "pass" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("non-empty path strings");
  });

  it("refuses an unknown verify verdict by value", () => {
    const result = parseResultBlock(
      fence({ done: true, changed: ["a.ts"], blocked: null, verify: "looks fine" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("pass, fail, cannot or null");
  });

  it("refuses blocked: \"\" — the one answer that cannot be acted on", () => {
    const result = parseResultBlock(
      fence({ done: true, changed: ["a.ts"], blocked: "", verify: "pass" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MALFORMED");
    expect(result.message).toContain("empty string");
  });

  it("reports a truncated block as MALFORMED, not MISSING", () => {
    const comment = [
      "```json",
      '{ "done": true, "changed": ["a.ts"], "blocked": null, "verify": ',
      "```",
    ].join("\n");
    const result = parseResultBlock(comment);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MALFORMED");
    expect(result.message).toContain("does not parse");
  });

  it("treats an UNCLOSED fence as absent — a cut-off comment is not a block", () => {
    const result = parseResultBlock(
      ['```json', JSON.stringify(GOOD)].join("\n"),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("RESULT_BLOCK_MISSING");
  });
});

describe("parseResultBlock — blocked non-empty", () => {
  it("accepts a real blocker and keeps the sentence", () => {
    const result = parseResultBlock(
      fence({
        done: false,
        changed: ["packages/cli/src/index.ts"],
        blocked: "The hosted route has no assignee field; need an owner decision.",
        verify: "cannot",
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.block.blocked).toBe(
      "The hosted route has no assignee field; need an owner decision.",
    );
    expect(result.block.done).toBe(false);
  });
});
