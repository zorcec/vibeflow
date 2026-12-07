/**
 * `@handle` parsing (ticket qd820v3aopbtov8wj37c5g8u) — one row per way a
 * body can contain `@` WITHOUT naming a watcher, plus the two bounds
 * (dedupe, cap) that keep one comment from becoming a fan-out.
 *
 * Pure functions, no I/O: nothing here touches the notification log, the
 * roster or the environment.
 */
import { describe, it, expect } from "vitest";
import {
  MAX_MENTIONS,
  parseMentions,
  resolveMentions,
} from "../../src/core/mentions.js";

describe("parseMentions", () => {
  it("ignores an email address (an @ preceded by a word character)", () => {
    expect(parseMentions("mail me at tom@example.com please")).toEqual([]);
    expect(parseMentions("tom@example.com")).toEqual([]);
    // The address does not hide a REAL mention beside it.
    expect(parseMentions("cc tom@example.com, ping @pi-1479")).toEqual([
      { handle: "pi-1479", index: 25 },
    ]);
  });

  it("ignores a handle inside inline code", () => {
    expect(parseMentions("use `@pi-1479` in the example")).toEqual([]);
    expect(parseMentions("`code` then @pi-1479")).toEqual([
      { handle: "pi-1479", index: 12 },
    ]);
  });

  it("ignores handles inside a fenced code block", () => {
    const body = [
      "ship it @pi-1479",
      "```",
      "config: mention @pi-0001 here",
      "```",
      "and @pi-2222 too",
    ].join("\n");
    const found = parseMentions(body);
    expect(found.map((m) => m.handle)).toEqual(["pi-1479", "pi-2222"]);
    // Indices point into the ORIGINAL text — code masking never shifts them.
    expect(body.slice(found[0]!.index, found[0]!.index + 8)).toBe("@pi-1479");
    expect(body.slice(found[1]!.index, found[1]!.index + 8)).toBe("@pi-2222");
  });

  it("stops the handle at trailing punctuation", () => {
    // Comma/exclamation are outside the class; a sentence-final period is
    // inside it (handles may contain dots) and is trimmed off the end.
    expect(parseMentions("ping @pi-1479, then @pi-0001! and @pi-2222.")).toEqual(
      [
        { handle: "pi-1479", index: 5 },
        { handle: "pi-0001", index: 20 },
        { handle: "pi-2222", index: 34 },
      ],
    );
  });

  it("dedupes a repeated handle case-insensitively, keeping the FIRST index", () => {
    expect(parseMentions("@pi-1479 ping, again @PI-1479 and @pi-1479")).toEqual([
      { handle: "pi-1479", index: 0 },
    ]);
  });

  it(`caps at ${MAX_MENTIONS} distinct handles`, () => {
    const body = Array.from(
      { length: MAX_MENTIONS + 5 },
      (_, i) => `@pi-${String(i).padStart(4, "0")}`,
    ).join(" ");
    const found = parseMentions(body);
    expect(found).toHaveLength(MAX_MENTIONS);
    expect(found[0]!.handle).toBe("pi-0000");
    expect(found[MAX_MENTIONS - 1]!.handle).toBe(
      `pi-${String(MAX_MENTIONS - 1).padStart(4, "0")}`,
    );
    // The cap counts DISTINCT handles: repeats of one handle never crowd out
    // a later, different one (dedupe runs first, then the cap).
    const repeats = `${"@pi-1479 ".repeat(12)}@pi-9999`;
    expect(parseMentions(repeats)).toEqual([
      { handle: "pi-1479", index: 0 },
      { handle: "pi-9999", index: 108 },
    ]);
  });
});

describe("resolveMentions", () => {
  it("returns the known spelling case-insensitively and drops strangers", () => {
    expect(resolveMentions(["PI-1479", "nobody", "pi-1479"], ["pi-1479"])).toEqual([
      "pi-1479",
    ]);
  });
});
