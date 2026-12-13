/**
 * `--board <id|dir>` on the agents surface — a PROJECT POINTER, never a global
 * selector (P4-2; ticket ed44u6f5mjrueeukfinenusi).
 *
 * WHY THIS MODULE EXISTS. ADR-0005 made auth project-scoped precisely because a
 * machine-global selection is a silent-wrong-board bug: "a login in one project
 * hijacks every other". A `--board` that picks a board out of thin air is the
 * same failure wearing a flag — the command would act on a board that is not
 * the one this directory belongs to, and NOTHING in the output would say so.
 *
 * THE RULE, in one sentence: the board is resolved FROM THE PROJECT, and
 * `--board` can only CONFIRM that resolution or re-root the command onto another
 * project — it can never redirect an act to a foreign board.
 *
 * Two spellings, two meanings:
 *  - `--board <dir>` — a POINTER TO A PROJECT (like `git -C`). The command runs
 *    against that project root: its pointer, its settings, its registry. This is
 *    not a cross-board act: the whole command moved. It refuses
 *    `BOARD_POINTER_NOT_A_PROJECT` for a directory that is not a project.
 *  - `--board <boardId>` — an ASSERTION about this project. Accepted only when
 *    it names the board this project's pointer already links to; anything else
 *    is refused, because accepting it would be the silent cross-board act.
 *
 * Refusal codes are named for the fix:
 *  - `NOT_CONNECTED` — this project has no board link (no pointer), so an id
 *    cannot be verified against it. The fix is the act that CREATES the link
 *    (`vibeflow login`), not a different flag value.
 *  - `BOARD_POINTER_MISMATCH` — this project is linked to board A and the flag
 *    named board B. Both ids are printed, plus the two honest ways forward.
 *  - `BOARD_POINTER_NOT_A_PROJECT` — a path spelling that is not a project.
 *
 * CACHING: nothing. The resolution is pure reads (`settings.json`, one
 * `statSync`), it writes no pointer and no cache anywhere — the project pointer
 * stays the ONLY record of which board a directory belongs to (ADR-0005), and
 * `~/.vibeflow` keeps exactly the credential file the login path owns.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { readProjectPointer, type ProjectWorkspacePointer } from "../../auth/project-pointer.js";
import { resolveProjectRoot } from "../project-root.js";

/** The named refusals. Each one is a code a script can branch on. */
export type BoardPointerRefusalCode =
  | "NOT_CONNECTED"
  | "BOARD_POINTER_MISMATCH"
  | "BOARD_POINTER_NOT_A_PROJECT";

export interface BoardPointerRefusal {
  ok: false;
  code: BoardPointerRefusalCode;
  message: string;
  suggestion: string;
}

/** Where the project came from — the difference the output must state. */
export type BoardPointerSource = "project" | "flag-path";

export interface BoardPointerResolution {
  ok: true;
  /** The project EVERYTHING in the command uses (registry, settings, auth). */
  projectDir: string;
  /** The linked board id, or null when this project IS its own local board. */
  boardId: string | null;
  /** This project's pointer, when it has one (the apiUrl a caller may need). */
  pointer: ProjectWorkspacePointer | null;
  source: BoardPointerSource;
  /** The ONE phrase a command prints, so "which board" is never a guess. */
  line: string;
}

export type BoardPointerResult = BoardPointerResolution | BoardPointerRefusal;

export interface ResolveBoardPointerOptions {
  /** The `--board` value, verbatim. */
  flag?: string | undefined;
  /** The directory the command was run in (never inferred here). */
  cwd: string;
}

function isDirectory(abs: string): boolean {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Is this `--board` value a PATH or a board id?
 *
 * A board id is an opaque token (the server's own id — no separators, no `~`,
 * never a directory that exists). A path is anything that looks like one or IS
 * one; treating a real directory as a board id would refuse a legitimate
 * `--board ../other-project`, which is the case this flag exists for.
 */
export function looksLikePath(flag: string, cwd: string): boolean {
  const value = flag.trim();
  if (value === "") return false;
  if (isAbsolute(value) || value.startsWith(".") || value.startsWith("~")) {
    return true;
  }
  if (value.includes("/") || value.includes("\\")) return true;
  return isDirectory(resolve(cwd, value));
}

/** Expand a leading `~` (a shell would have done it; `--board="~/x"` did not). */
function expandHome(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/")) return resolve(homedir(), value.slice(2));
  return value;
}

/** The printed phrase: WHICH board, and where that answer came from. */
export function describeBoardPointer(input: {
  boardId: string | null;
  projectDir: string;
  source: BoardPointerSource;
}): string {
  const where =
    input.source === "project"
      ? "this project's pointer"
      : `the project at ${input.projectDir}`;
  return input.boardId === null
    ? `local — ${input.source === "project" ? "this project is its own board" : `${input.projectDir} is its own board`}`
    : `${input.boardId} (${where})`;
}

/**
 * Resolve the project and its board for an agents command.
 *
 * Pure: reads the pointer, validates the path, decides — writes nothing, calls
 * no network, and never falls back to a machine-global value (there is none to
 * fall back to; that is the point of ADR-0005).
 */
export function resolveBoardPointer(
  options: ResolveBoardPointerOptions,
): BoardPointerResult {
  const cwd = resolve(options.cwd);
  const flag = options.flag?.trim() ?? "";

  // (a) No flag: the project it was run in, exactly as before this flag existed.
  if (flag === "") {
    const pointer = readProjectPointer(cwd);
    return {
      ok: true,
      projectDir: cwd,
      boardId: pointer?.id ?? null,
      pointer,
      source: "project",
      line: describeBoardPointer({
        boardId: pointer?.id ?? null,
        projectDir: cwd,
        source: "project",
      }),
    };
  }

  // (b) A PATH is a pointer to another PROJECT, not to another board: the whole
  //     command re-roots (pointer, settings, registry) so nothing acts across
  //     boards — the way `git -C <dir>` moves the repository, not the commits.
  if (looksLikePath(flag, cwd)) {
    const dir = resolve(cwd, expandHome(flag));
    const root = resolveProjectRoot(dir, { mode: "http" });
    if (!root.ok) {
      return {
        ok: false,
        code: "BOARD_POINTER_NOT_A_PROJECT",
        message: `--board ${flag} cannot be honoured: ${root.message}`,
        suggestion:
          "Point --board at a project directory (a .git or .vibeflow/ of its own), or pass a board id to assert which board THIS project is linked to.",
      };
    }
    const pointer = readProjectPointer(root.projectDir);
    return {
      ok: true,
      projectDir: root.projectDir,
      boardId: pointer?.id ?? null,
      pointer,
      source: "flag-path",
      line: describeBoardPointer({
        boardId: pointer?.id ?? null,
        projectDir: root.projectDir,
        source: "flag-path",
      }),
    };
  }

  // (c) A BOARD ID is an assertion about this project. There is no branch that
  //     adopts it: adopting a foreign id IS the silent cross-board act this
  //     ticket exists to prevent.
  const pointer = readProjectPointer(cwd);
  if (pointer === null) {
    return {
      ok: false,
      code: "NOT_CONNECTED",
      message:
        `--board ${flag} cannot be honoured: ${cwd} is not linked to any board (no .vibeflow/settings.json workspace pointer), ` +
        "so this command would be acting on a board that is not this project's — the cross-board act --board must never perform.",
      suggestion:
        "Link THIS project to that board with `vibeflow login` (it writes .vibeflow/settings.json), or pass --board <project-dir> to run against another project instead.",
    };
  }
  if (pointer.id !== flag) {
    return {
      ok: false,
      code: "BOARD_POINTER_MISMATCH",
      message:
        `--board ${flag} names a different board than this project is linked to (${pointer.id}) — refusing instead of switching boards silently. ` +
        "A command that walks into another board does not say so, which is the bug this pointer rule exists to prevent.",
      suggestion: `Run it in the project linked to ${flag}, or link THIS one with \`vibeflow login\` and re-run without --board.`,
    };
  }
  return {
    ok: true,
    projectDir: cwd,
    boardId: pointer.id,
    pointer,
    source: "project",
    line: describeBoardPointer({
      boardId: pointer.id,
      projectDir: cwd,
      source: "project",
    }),
  };
}
