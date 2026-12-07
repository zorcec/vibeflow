/**
 * `@` autocomplete grammar (ticket qd820v3aopbtov8wj37c5g8u). Pure, so the
 * cases are the contract: it must offer a name exactly when the CLI parser would
 * record that handle, and stay quiet everywhere else.
 */
import { describe, it, expect } from "vitest";
import {
  applyMentionQuery,
  filterMentionCandidates,
  findMentionQuery,
} from "../mention-suggest";

const typed = (text: string) => findMentionQuery(text, text.length);

describe("findMentionQuery", () => {
  it("finds a mention being typed at the caret", () => {
    expect(typed("ping @pi")).toEqual({ start: 5, query: "pi" });
  });

  it("offers everybody on a bare @", () => {
    expect(typed("@")).toEqual({ start: 0, query: "" });
  });

  it("ignores an email address", () => {
    expect(typed("mail me@host")).toBeNull();
    expect(typed("foo@bar.com")).toBeNull();
  });

  it("stops at a space: the handle is one word", () => {
    expect(typed("@pi 1479")).toBeNull();
    expect(typed("@pi-1479 and")).toBeNull();
  });

  it("keeps only the LAST mention on the line, and never crosses a newline", () => {
    expect(typed("@a @b")).toEqual({ start: 3, query: "b" });
    expect(typed("@a\n@b")).toEqual({ start: 3, query: "b" });
    expect(typed("first line @a")).toEqual({ start: 11, query: "a" });
  });

  it("closes once the query is too long to be a handle", () => {
    expect(typed(`@${"a".repeat(65)}`)).toBeNull();
  });
});

describe("filterMentionCandidates", () => {
  const people = [
    { name: "pi-1479", kind: "agent" as const },
    { name: "reviewer-2", kind: "agent" as const },
    { name: "PI-2000", kind: "agent" as const },
    { name: "pi-1479", kind: "agent" as const },
  ];

  it("prefers a prefix over a substring, dedupes, case-insensitive", () => {
    const out = filterMentionCandidates(people, "pi");
    // equal-length prefixes fall back to alphabetical; both beat a substring
    expect(out.map((c) => c.name)).toEqual(["pi-1479", "PI-2000"]);
  });

  it("returns everyone (capped) for an empty query", () => {
    const out = filterMentionCandidates(people, "");
    expect(out.length).toBeLessThanOrEqual(6);
    expect(out[0].name.toLowerCase()).toContain("pi");
  });

  it("says nothing when nobody matches", () => {
    expect(filterMentionCandidates(people, "zzz")).toEqual([]);
  });
});

describe("applyMentionQuery", () => {
  it("splices the name, keeps the trailing space and the caret after it", () => {
    const text = "ping @pi please";
    const mention = findMentionQuery("ping @pi", 8);
    if (mention === null) throw new Error("no mention");
    const out = applyMentionQuery(text, mention, 8, "pi-1479");
    expect(out.value).toBe("ping @pi-1479  please");
    expect(out.caret).toBe("ping @pi-1479 ".length);
  });
});

/**
 * The rendering side of a mention: the SAME visual language as a `#taskId`
 * reference (ticket qd820v3aopbtov8wj37c5g8u). Pinned here, next to the
 * grammar, because the two must agree on what counts as a handle.
 */
describe("renderMarkdown marks @handles like #task refs", () => {
  it("wraps a handle in data-mention with the reference styling", async () => {
    const { renderMarkdown } = await import("../../../../renderMarkdown");
    const html = renderMarkdown("ping @pi-1479 about it");
    expect(html).toContain('data-mention="pi-1479"');
    expect(html).toContain("--t-accent-soft");
    expect(html).toContain("Menlo,monospace");
  });

  it("leaves an email alone and still marks a real handle beside it", async () => {
    const { renderMarkdown } = await import("../../../../renderMarkdown");
    const html = renderMarkdown("mail me@host.com and ping @pi-1479");
    expect(html).not.toContain('data-mention="host"');
    expect(html).toContain('data-mention="pi-1479"');
  });

  it("keeps a task reference and a mention side by side", async () => {
    const { renderMarkdown } = await import("../../../../renderMarkdown");
    const id = "a".repeat(30);
    const html = renderMarkdown(`see #${id} by @pi-1479`);
    expect(html).toContain("data-task-ref");
    expect(html).toContain('data-mention="pi-1479"');
  });
});
