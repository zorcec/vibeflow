/**
 * `--board` is a PROJECT POINTER, not a global selector (P4-2;
 * ticket ed44u6f5mjrueeukfinenusi).
 *
 * WHAT THIS SUITE PINS, and why each one is a real bug it prevents:
 *  1. **No flag → the project's own board.** The pointer in `.vibeflow/settings.json`
 *     is the ONLY record of which board a directory belongs to (ADR-0005). A
 *     command that resolved a board from anywhere else would act on a board the
 *     human is not looking at.
 *  2. **A board id can CONFIRM, never SWITCH.** Naming this project's board is
 *     accepted and printed; naming a different one is refused with
 *     `BOARD_POINTER_MISMATCH` and BOTH ids in the message. Silently switching is
 *     the class of bug this ticket exists to prevent ("a login in one project
 *     hijacks every other" — the auth twin).
 *  3. **An unlinked project refuses rather than guessing.** `NOT_CONNECTED`
 *     names the act that creates the link (`vibeflow login`), not another flag.
 *  4. **A directory re-roots the whole command.** `--board ../other` runs against
 *     that project (its pointer, its registry), the way `git -C` moves the repo —
 *     nothing acts ACROSS boards. A directory that is not a project is refused.
 *  5. **Nothing is cached.** Two resolutions leave the project byte-identical and
 *     create no file anywhere: the pointer stays the only record.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeProjectPointer } from "../../src/auth/project-pointer.js";
import {
  describeBoardPointer,
  looksLikePath,
  resolveBoardPointer,
} from "../../src/core/agents/board-pointer.js";

let root: string;
let projectA: string;
let projectB: string;
let bare: string;

/** A project with a vibeflow store and a pointer to `boardId`. */
function makeProject(name: string, boardId?: string): string {
  const dir = join(root, name);
  mkdirSync(join(dir, ".vibeflow"), { recursive: true });
  if (boardId !== undefined) {
    writeProjectPointer(dir, { apiUrl: "http://localhost:3987", id: boardId });
  }
  return dir;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vf-board-pointer-"));
  projectA = makeProject("proj-a", "board-a");
  projectB = makeProject("proj-b", "board-b");
  bare = makeProject("no-link");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("resolveBoardPointer — the board comes from the PROJECT", () => {
  it("resolves this project's own board and says WHICH board it resolved", () => {
    const result = resolveBoardPointer({ cwd: projectA });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.projectDir).toBe(projectA);
    expect(result.boardId).toBe("board-a");
    expect(result.source).toBe("project");
    expect(result.line).toBe("board-a (this project's pointer)");
    expect(result.pointer?.apiUrl).toBe("http://localhost:3987");
  });

  it("two projects resolve two DIFFERENT boards — nothing is machine-global", () => {
    const a = resolveBoardPointer({ cwd: projectA });
    const b = resolveBoardPointer({ cwd: projectB });
    if (!a.ok || !b.ok) throw new Error("expected both to resolve");
    expect(a.boardId).toBe("board-a");
    expect(b.boardId).toBe("board-b");
    expect(a.projectDir).not.toBe(b.projectDir);
  });

  it("a project with no pointer is its OWN local board — not some other board", () => {
    const result = resolveBoardPointer({ cwd: bare });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.boardId).toBeNull();
    expect(result.line).toBe("local — this project is its own board");
  });

  it("an explicit board id naming THIS project's board is accepted (a confirmation)", () => {
    const result = resolveBoardPointer({ flag: "board-a", cwd: projectA });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.boardId).toBe("board-a");
    expect(result.source).toBe("project");
  });

  it("REFUSES a board id that disagrees with the pointer, instead of switching", () => {
    const result = resolveBoardPointer({ flag: "board-b", cwd: projectA });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("BOARD_POINTER_MISMATCH");
    // Both ids are named: the human has to be able to see the disagreement.
    expect(result.message).toContain("board-b");
    expect(result.message).toContain("board-a");
    expect(result.suggestion).toContain("login");
  });

  it("REFUSES a board id on an unlinked project — there is nothing to confirm against", () => {
    const result = resolveBoardPointer({ flag: "board-a", cwd: bare });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOT_CONNECTED");
    expect(result.message).toContain("not linked");
    expect(result.suggestion).toContain("vibeflow login");
  });

  it("refuses case-insensitively-different ids too: ids are exact tokens", () => {
    const result = resolveBoardPointer({ flag: "BOARD-A", cwd: projectA });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("BOARD_POINTER_MISMATCH");
  });
});

describe("resolveBoardPointer — a directory re-roots the command", () => {
  it("moves the whole command onto that project, and prints which board it found", () => {
    const result = resolveBoardPointer({ flag: projectB, cwd: projectA });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.projectDir).toBe(projectB);
    expect(result.boardId).toBe("board-b");
    expect(result.source).toBe("flag-path");
    expect(result.line).toBe(`board-b (the project at ${projectB})`);
  });

  it("a relative path resolves against the cwd", () => {
    const result = resolveBoardPointer({ flag: "../proj-b", cwd: projectA });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.boardId).toBe("board-b");
  });

  it("a pointed-at project with no pointer is ITS OWN local board", () => {
    const result = resolveBoardPointer({ flag: bare, cwd: projectA });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.boardId).toBeNull();
    expect(result.line).toBe(`local — ${bare} is its own board`);
  });

  it("refuses a directory that is not a project", () => {
    const plain = join(root, "plain");
    mkdirSync(plain, { recursive: true });
    const result = resolveBoardPointer({ flag: plain, cwd: projectA });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("BOARD_POINTER_NOT_A_PROJECT");
    expect(result.suggestion).toContain("project directory");
  });

  it("refuses a path spelling that does not exist", () => {
    const result = resolveBoardPointer({ flag: "./nope", cwd: projectA });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("BOARD_POINTER_NOT_A_PROJECT");
  });
});

describe("looksLikePath — an id is an id, a path is a path", () => {
  it("treats an opaque board id as an id", () => {
    expect(looksLikePath("board-a", projectA)).toBe(false);
    expect(looksLikePath("mxl7g2om01", projectA)).toBe(false);
  });

  it("treats every path spelling as a path", () => {
    expect(looksLikePath("./other", projectA)).toBe(true);
    expect(looksLikePath("../other", projectA)).toBe(true);
    expect(looksLikePath("/tmp/other", projectA)).toBe(true);
    expect(looksLikePath("~/other", projectA)).toBe(true);
    expect(looksLikePath("deep/other", projectA)).toBe(true);
  });

  it("treats a bare name that IS an existing directory as a path", () => {
    expect(looksLikePath("proj-b", root)).toBe(true);
  });

  it("an empty value is neither", () => {
    expect(looksLikePath("   ", projectA)).toBe(false);
  });
});

describe("describeBoardPointer — the sentence never leaves the board implicit", () => {
  it("names the pointer source, the directory source, and the local case", () => {
    expect(
      describeBoardPointer({ boardId: "b1", projectDir: "/p", source: "project" }),
    ).toBe("b1 (this project's pointer)");
    expect(
      describeBoardPointer({ boardId: "b2", projectDir: "/q", source: "flag-path" }),
    ).toBe("b2 (the project at /q)");
    expect(
      describeBoardPointer({ boardId: null, projectDir: "/p", source: "project" }),
    ).toBe("local — this project is its own board");
    expect(
      describeBoardPointer({ boardId: null, projectDir: "/q", source: "flag-path" }),
    ).toBe("local — /q is its own board");
  });
});

describe("nothing is cached, written or invented (ADR-0005)", () => {
  it("leaves the project byte-identical and creates no file", () => {
    const settings = join(projectA, ".vibeflow", "settings.json");
    const before = readFileSync(settings, "utf8");
    const listing = readdirSync(join(projectA, ".vibeflow")).sort();

    resolveBoardPointer({ cwd: projectA });
    resolveBoardPointer({ flag: "board-a", cwd: projectA });
    resolveBoardPointer({ flag: projectB, cwd: projectA });
    resolveBoardPointer({ flag: "board-b", cwd: projectA });

    expect(readFileSync(settings, "utf8")).toBe(before);
    expect(readdirSync(join(projectA, ".vibeflow")).sort()).toEqual(listing);
  });

  it("does not write a pointer into the project it was pointed AT", () => {
    const settings = join(bare, ".vibeflow", "settings.json");
    expect(existsSync(settings)).toBe(false);
    resolveBoardPointer({ flag: bare, cwd: projectA });
    expect(existsSync(settings)).toBe(false);
  });
});
