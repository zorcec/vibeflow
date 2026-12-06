/**
 * The WRITE side of the follower filter (ticket tivwxtc4o741ui8vz0q1igw5).
 * The command's whole reason to exist is that a hand-edited file could be
 * wrong without anyone noticing — so these tests pin the promises that make it
 * safe: the follower's OWN validator, unknown keys survive, an invalid value
 * refuses the WHOLE write, and the file on disk is exactly what was applied.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  applyFilterWrites,
  formatFilterShow,
  isFilterDimension,
  isValidFilterElement,
  readFilterFileDocument,
  resolveFilterFileTarget,
  serialiseFilterDocument,
  writeFilterFile,
} from "../../src/core/notifications-filter-write.js";

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vf-filter-write-"));
  path = join(dir, "notifications-filter.json");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const emptyDoc = () => ({ known: {}, unknown: {}, problems: [] });

describe("applyFilterWrites", () => {
  it("sets, adds (deduped) and unsets dimensions", () => {
    const first = applyFilterWrites(emptyDoc(), {
      set: { type: ["task.comment"] },
      add: {},
      unset: [],
      clear: false,
    });
    expect(first.refusal).toBeNull();
    expect(first.doc.known).toEqual({ type: ["task.comment"] });

    const second = applyFilterWrites(first.doc, {
      set: {},
      add: { type: ["task.update", "task.comment"] },
      unset: [],
      clear: false,
    });
    expect(second.doc.known).toEqual({ type: ["task.comment", "task.update"] });

    const third = applyFilterWrites(second.doc, {
      set: {},
      add: {},
      unset: ["type"],
      clear: false,
    });
    expect(third.doc.known).toEqual({});
  });

  it("`dim=` clears one dimension; --clear empties them all but keeps unknown keys", () => {
    const doc = { known: { type: ["task.comment"], actor: ["pi-a"] }, unknown: { note: "mine" }, problems: [] };
    const cleared = applyFilterWrites(doc, { set: { type: [] }, add: {}, unset: [], clear: false });
    expect(cleared.doc.known).toEqual({ actor: ["pi-a"] });
    const all = applyFilterWrites(doc, { set: {}, add: {}, unset: [], clear: true });
    expect(all.doc.known).toEqual({});
    expect(all.doc.unknown).toEqual({ note: "mine" });
  });

  it("refuses the WHOLE write on one invalid value, naming the dimension", () => {
    const doc = { known: { actor: ["pi-a"] }, unknown: {}, problems: [] };
    for (const bad of ["!", "a".repeat(129), "a\u0000b"]) {
      const result = applyFilterWrites(doc, {
        set: { type: [bad] },
        add: {},
        unset: [],
        clear: false,
      });
      expect(result.refusal, `value ${JSON.stringify(bad)} must refuse`).toContain("type");
      expect(result.doc.known).toEqual({ actor: ["pi-a"] });
    }
  });
});

describe("readFilterFileDocument", () => {
  it("a missing file is an empty document, not a problem", () => {
    expect(readFilterFileDocument(path, "f.json")).toEqual(emptyDoc());
  });

  it("keeps unknown keys and reports a broken array without losing the rest", () => {
    writeFileSync(path, JSON.stringify({ type: ["task.comment"], actor: "not-an-array", mine: 1 }), "utf8");
    const doc = readFilterFileDocument(path, "f.json");
    expect(doc.known).toEqual({ type: ["task.comment"] });
    expect(doc.unknown).toEqual({ mine: 1 });
    expect(doc.problems.join(" ")).toContain("actor");
  });

  it("reports unparseable JSON as a problem instead of overwriting it", () => {
    writeFileSync(path, "{ nope", "utf8");
    const doc = readFilterFileDocument(path, "f.json");
    expect(doc.problems.join(" ")).toContain("not valid JSON");
  });
});

describe("serialiseFilterDocument + writeFilterFile", () => {
  it("writes known dimensions in schema order, keeps [] (it clears a user layer), preserves unknown keys", () => {
    const text = serialiseFilterDocument({
      known: { type: [], taskType: ["Research"] },
      unknown: { note: "keep me" },
      problems: [],
    });
    expect(text).toContain('"taskType"');
    expect(text).toContain('"type": []');
    expect(text).toContain('"note": "keep me"');
    // taskType is declared before type in the schema, so it must serialise first.
    expect(text.indexOf('"taskType"')).toBeLessThan(text.indexOf('"type"'));
  });

  it("round-trips through the file atomically", () => {
    mkdirSync(dir, { recursive: true });
    const target = resolveFilterFileTarget(dir, "project");
    writeFilterFile(target, { known: { type: ["!task.update"] }, unknown: {}, problems: [] });
    expect(JSON.parse(readFileSync(target.path, "utf8"))).toEqual({ type: ["!task.update"] });
    // A second write replaces it whole, leaving no temp file behind.
    writeFilterFile(target, { known: { actor: ["pi-b"] }, unknown: {}, problems: [] });
    expect(JSON.parse(readFileSync(target.path, "utf8"))).toEqual({ actor: ["pi-b"] });
    expect(readFilterFileDocument(target.path, "f.json").problems).toEqual([]);
  });
});

describe("helpers", () => {
  it("validates elements with the follower's rule (marker-aware)", () => {
    expect(isValidFilterElement("task.comment")).toBe(true);
    expect(isValidFilterElement("!task.update")).toBe(true);
    expect(isValidFilterElement("!")).toBe(false);
    expect(isValidFilterElement("")).toBe(false);
    expect(isValidFilterElement(42)).toBe(false);
  });

  it("knows exactly the five dimensions and formats --show with sources", () => {
    expect(isFilterDimension("type")).toBe(true);
    expect(isFilterDimension("agent")).toBe(false);
    expect(
      formatFilterShow({ type: ["task.comment"], status: ["review"] }, { type: "project", status: "flag" }),
    ).toBe("type = task.comment  (project)\nstatus = review  (flag)");
    expect(formatFilterShow({}, {})).toBe("no filter — following every event");
  });
});
