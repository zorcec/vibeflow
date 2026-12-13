/**
 * `tasks --aggregate <parent>` — the CLI wiring of the aggregate report
 * (workflow §12.1 stage 8 + stage 10, §12.2; ticket
 * wac9e6v3y1fdffb96em0m8kp).
 *
 * The pure reader is pinned in `tests/unit/aggregate-children.test.ts`. This
 * suite pins the two things the previous attempt got WRONG, both of which are
 * wiring, not parsing:
 *
 *  1. `--json` carried a DIFFERENT answer than the text form: the JSON path
 *     emitted the store's child order while the text path sorted its own copy.
 *     The fix is one assembled report rendered twice, and the fixture is built
 *     so the two orders are OBSERVABLY different (ids sort alphabetically as
 *     blocked → quiet → review, while the report reads review → blocked →
 *     quiet: what waits on a human first). A test that cannot tell the two
 *     orders apart cannot prove this.
 *  2. `--aggregate` COMBINED WITH A WRITE FLAG performed the write. A report
 *     that silently moves the board while answering a question about it is
 *     worse than no report. The refusal test reads the store's bytes before
 *     and after, so a refusal that wrote anyway fails here.
 *
 * Plus the two answers the ticket names: a child with no block is reported as
 * "NO RESULT BLOCK YET — <why>" (never a blank line), and the block is parsed
 * by the SAME shared reader the submit path warns with.
 *
 * Runs the commander tree in-process (the `result-block-gate.test.ts`
 * pattern), so the assertions need no built `dist/`.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Command } from "commander";

let createProgram: () => Command;

beforeAll(async () => {
  process.env.VIBEFLOW_TELEMETRY = "0";
  process.env.VIBEFLOW_CLI_SKIP_PARSE = "1";
  process.env.VIBEFLOW_CLI_SKIP_REFRESH = "1";
  try {
    ({ createProgram } = await import("../../src/index.js"));
  } finally {
    delete process.env.VIBEFLOW_CLI_SKIP_PARSE;
    delete process.env.VIBEFLOW_CLI_SKIP_REFRESH;
  }
});

type Captured = {
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
  logged: string[];
};

async function settle(size: () => number): Promise<void> {
  for (let tick = 0; tick < 50; tick++) {
    await new Promise((r) => setTimeout(r, 10));
    if (size() > 0) break;
  }
  let last = -1;
  let quiet = 0;
  for (let tick = 0; tick < 250; tick++) {
    await new Promise((r) => setTimeout(r, 10));
    const now = size();
    quiet = now === last ? quiet + 1 : 0;
    last = now;
    if (quiet >= 3) return;
  }
}

async function runCli(args: string[], home: string): Promise<Captured> {
  const previous = {
    stdout: process.stdout.write.bind(process.stdout),
    stderr: process.stderr.write.bind(process.stderr),
    exitCode: process.exitCode,
    home: process.env.HOME,
  };
  const logged: string[] = [];
  let stdout = "";
  let stderr = "";
  (process.stdout.write as unknown) = (chunk: string) => {
    stdout += chunk;
    return true;
  };
  (process.stderr.write as unknown) = (chunk: string) => {
    stderr += chunk;
    return true;
  };
  const logSpy = vi
    .spyOn(console, "log")
    .mockImplementation((...parts: unknown[]) => {
      logged.push(parts.map(String).join(" "));
    });
  process.exitCode = undefined;
  process.env.HOME = home;
  try {
    const program = createProgram();
    await program.parseAsync(["tasks", ...args], { from: "user" });
    await settle(() => stdout.length + stderr.length + logged.length);
    return { stdout, stderr, exitCode: process.exitCode, logged };
  } finally {
    logSpy.mockRestore();
    (process.stdout.write as unknown) = previous.stdout;
    (process.stderr.write as unknown) = previous.stderr;
    process.exitCode = previous.exitCode;
    if (previous.home === undefined) delete process.env.HOME;
    else process.env.HOME = previous.home;
  }
}

const PARENT = "aggparent0001";
const CHILD_REVIEW = "aggrev0001";
const CHILD_BLOCKED = "aggblock0001";
const CHILD_QUIET = "aggquiet0001";

const DONE_BLOCK = {
  done: true,
  changed: [
    "packages/cli/src/index.ts",
    "packages/cli/tests/unit/tasks-aggregate.test.ts",
  ],
  blocked: null,
  verify: "pass",
};

const BLOCKED_BLOCK = {
  done: false,
  changed: ["packages/cli/src/core/aggregate-children.ts"],
  blocked: "Need an owner decision on branch naming.",
  verify: "cannot",
};

function blockComment(text: string, block: unknown): string {
  return `${text}\n\n\`\`\`json\n${JSON.stringify(block)}\n\`\`\``;
}

interface TaskFixture {
  id: string;
  title: string;
  status: string;
  verified?: boolean;
  comments?: Array<Record<string, unknown>>;
  links?: Array<{ taskId: string; type: string }>;
}

function writeTask(
  tasksDir: string,
  task: TaskFixture,
  createdAt = "2026-12-13T09:00:00.000Z",
): void {
  writeFileSync(
    join(tasksDir, `${task.id}.json`),
    JSON.stringify(
      {
        id: task.id,
        title: task.title,
        description: "",
        status: task.status,
        ...(task.verified === undefined ? {} : { verified: task.verified }),
        created: createdAt,
        updated: createdAt,
        comments: task.comments ?? [],
        files: [],
        tags: [],
        ...(task.links ? { links: task.links } : {}),
      },
      null,
      2,
    ),
    "utf-8",
  );
}

const AGENT_COMMENT = (id: string, text: string) => ({
  id,
  author: "agent",
  text,
  createdAt: "2026-12-13T11:00:00.000Z",
});

/**
 * A scratch parent with the three children the ticket names:
 *
 *  - `aggrev0001`  review, verified, submitted WITH a result block (done, pass);
 *  - `aggblock0001` in-progress, its block says what blocks it;
 *  - `aggquiet0001` todo, no comments at all — no block yet.
 *
 * The ids are chosen so STORE order (by filename) and REPORT order differ:
 * blocked < quiet < review alphabetically, review < in-progress < todo in the
 * report. That difference is what makes the "same answer" test bite.
 */
function fixture(prefix: string) {
  const base = mkdtempSync(join(tmpdir(), prefix));
  const store = join(base, "store");
  const home = join(base, "home");
  const tasksDir = join(store, ".vibeflow", "tasks", "2026-12-13");
  mkdirSync(tasksDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(store, ".vibeflow", "settings.json"),
    JSON.stringify({
      autoCommit: false,
      autoPush: false,
      autoComment: false,
      requireVerifyBeforeReview: false,
      createBranch: false,
    }),
    "utf-8",
  );
  writeTask(tasksDir, {
    id: PARENT,
    title: "Aggregate parent",
    status: "in-progress",
  });
  writeTask(tasksDir, {
    id: CHILD_REVIEW,
    title: "Child with a block",
    status: "review",
    verified: true,
    links: [{ taskId: PARENT, type: "parent" }],
    comments: [
      AGENT_COMMENT(
        "c-rev",
        blockComment("**Done.** Suite green.", DONE_BLOCK),
      ),
    ],
  });
  writeTask(tasksDir, {
    id: CHILD_BLOCKED,
    title: "Child that is blocked",
    status: "in-progress",
    links: [{ taskId: PARENT, type: "parent" }],
    comments: [
      AGENT_COMMENT(
        "c-blk",
        blockComment("**Partial.** Waiting on the owner.", BLOCKED_BLOCK),
      ),
    ],
  });
  writeTask(tasksDir, {
    id: CHILD_QUIET,
    title: "Child that has not reported",
    status: "todo",
    links: [{ taskId: PARENT, type: "parent" }],
  });
  return {
    base,
    store,
    home,
    tasksDir,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

/** Every byte under `.vibeflow/`, keyed by path — the "store untouched" proof. */
function storeSnapshot(store: string): Record<string, string> {
  const root = join(store, ".vibeflow");
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[path.slice(root.length)] = readFileSync(path, "utf-8");
    }
  };
  walk(root);
  return out;
}

/** The child lines of the human report, in the order they were printed. */
function childLines(logged: string[]): string[] {
  return logged.filter((line) =>
    [CHILD_REVIEW, CHILD_BLOCKED, CHILD_QUIET].some((id) => line.includes(id)),
  );
}

function idsInOrder(lines: string[]): string[] {
  return lines.map((line) => {
    const match = [CHILD_REVIEW, CHILD_BLOCKED, CHILD_QUIET].find((id) =>
      line.includes(id),
    );
    if (!match) throw new Error(`no child id in line: ${line}`);
    return match;
  });
}

interface JsonReport {
  parent: { id: string; title: string };
  children: Array<{
    id: string;
    title: string;
    status: string;
    verdict: string;
    block: typeof DONE_BLOCK | null;
    note: string | null;
  }>;
  withResultBlock: number;
  withoutResultBlock: number;
}

function reportOf(run: Captured): JsonReport {
  const envelope = JSON.parse(run.stdout.trim()) as {
    ok: boolean;
    report: JsonReport;
  };
  expect(envelope.ok).toBe(true);
  return envelope.report;
}

describe("tasks --aggregate", () => {
  it("prints one line per child: id, status, verdict, changed[]", async () => {
    const f = fixture("vf-aggregate-text-");
    try {
      const run = await runCli([f.store, "--aggregate", PARENT], f.home);
      expect(run.exitCode).toBeUndefined();
      const text = run.logged.join("\n");
      expect(text).toContain(`${PARENT} — Aggregate parent (3 children)`);
      const lines = childLines(run.logged);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toContain("verdict=pass");
      expect(lines[0]).toContain(
        "changed: packages/cli/src/index.ts, packages/cli/tests/unit/tasks-aggregate.test.ts",
      );
      expect(lines[1]).toContain(
        'blocked: "Need an owner decision on branch naming."',
      );
      expect(lines[2]).toContain("verdict=none");
      expect(run.logged[run.logged.length - 1]).toBe(
        "2 with a result block · 1 without",
      );
    } finally {
      f.cleanup();
    }
  });

  it("reports a child with no block BY NAME, never a blank line", async () => {
    const f = fixture("vf-aggregate-noblock-");
    try {
      const run = await runCli([f.store, "--aggregate", PARENT], f.home);
      const quiet = childLines(run.logged).find((line) =>
        line.includes(CHILD_QUIET),
      );
      expect(quiet).toBeDefined();
      expect(quiet).toContain("NO RESULT BLOCK YET");
      expect(quiet).toContain("no comments yet");
      expect(quiet?.trim()).not.toBe("");
    } finally {
      f.cleanup();
    }
  });

  it("reads the order review → in-progress → todo, not the store's order", async () => {
    const f = fixture("vf-aggregate-order-");
    try {
      const run = await runCli([f.store, "--aggregate", PARENT], f.home);
      expect(idsInOrder(childLines(run.logged))).toEqual([
        CHILD_REVIEW,
        CHILD_BLOCKED,
        CHILD_QUIET,
      ]);
      // …and the store lists them in a DIFFERENT order, so the assertion above
      // is a choice this command makes, not an accident of the fixture.
      const storeOrder = readdirSync(f.tasksDir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.replace(/\.json$/, ""))
        .filter((id) => id !== PARENT);
      expect(storeOrder).toEqual([CHILD_BLOCKED, CHILD_QUIET, CHILD_REVIEW]);
    } finally {
      f.cleanup();
    }
  });

  it("carries the SAME answer in --json (one report, two renderings)", async () => {
    const f = fixture("vf-aggregate-json-");
    try {
      const textRun = await runCli([f.store, "--aggregate", PARENT], f.home);
      const jsonRun = await runCli(
        [f.store, "--aggregate", PARENT, "--json"],
        f.home,
      );
      expect(jsonRun.exitCode).toBeUndefined();
      const report = reportOf(jsonRun);
      // The gap this ticket exists for: the two forms used to disagree on
      // order (JSON in store order, text sorted).
      expect(report.children.map((child) => child.id)).toEqual(
        idsInOrder(childLines(textRun.logged)),
      );
      expect(report.children.map((child) => child.id)).toEqual([
        CHILD_REVIEW,
        CHILD_BLOCKED,
        CHILD_QUIET,
      ]);
      expect(report.parent).toEqual({
        id: PARENT,
        title: "Aggregate parent",
      });
      expect(report.withResultBlock).toBe(2);
      expect(report.withoutResultBlock).toBe(1);
      // …and the same DATA, not just the same order.
      expect(report.children[0].block).toEqual(DONE_BLOCK);
      expect(report.children[1].block).toEqual(BLOCKED_BLOCK);
      expect(report.children[1].verdict).toBe("none");
      expect(report.children[2].block).toBeNull();
      expect(report.children[2].note).toContain("no comments yet");
      // A --json run prints no human lines at all.
      expect(textRun.logged.join("\n")).not.toBe("");
      expect(jsonRun.logged).toEqual([]);
    } finally {
      f.cleanup();
    }
  });

  it("REFUSES a write flag before any mutation, and touches no byte", async () => {
    const f = fixture("vf-aggregate-write-");
    try {
      const before = storeSnapshot(f.store);
      const run = await runCli(
        [
          f.store,
          "--aggregate",
          PARENT,
          "--edit",
          CHILD_QUIET,
          "--set-status",
          "done",
          "--comment",
          "written by the report that promised not to write",
        ],
        f.home,
      );
      expect(run.exitCode).not.toBeUndefined();
      // Refusals travel on stderr (the `outputEnvelope` contract: stdout stays
      // empty when nothing happened), so the store-untouched proof below is
      // read from the disk, not from the message.
      const text = run.stderr;
      expect(text).toContain("--aggregate is a read-only report");
      expect(text).toContain("--edit");
      expect(text).toContain("--set-status");
      expect(text).toContain("nothing was changed");
      // The proof that matters: not a byte moved, not a comment written.
      expect(storeSnapshot(f.store)).toEqual(before);
      const quiet = JSON.parse(
        readFileSync(join(f.tasksDir, `${CHILD_QUIET}.json`), "utf-8"),
      ) as { status: string; comments: unknown[] };
      expect(quiet.status).toBe("todo");
      expect(quiet.comments).toEqual([]);
      // And no report was printed over the refusal.
      expect(childLines(run.logged)).toEqual([]);
    } finally {
      f.cleanup();
    }
  });

  it("refuses --add as well, creating nothing", async () => {
    const f = fixture("vf-aggregate-add-");
    try {
      const before = storeSnapshot(f.store);
      const run = await runCli(
        [
          f.store,
          "--aggregate",
          PARENT,
          "--add",
          "--title",
          "A task the report must not create",
        ],
        f.home,
      );
      expect(run.exitCode).not.toBeUndefined();
      expect(run.stderr).toContain("--add");
      expect(storeSnapshot(f.store)).toEqual(before);
    } finally {
      f.cleanup();
    }
  });

  it("refuses another read mode, so one call answers one question", async () => {
    const f = fixture("vf-aggregate-get-");
    try {
      const run = await runCli(
        [f.store, "--aggregate", PARENT, "--get", CHILD_QUIET],
        f.home,
      );
      expect(run.exitCode).not.toBeUndefined();
      expect(run.stderr).toContain("--get");
    } finally {
      f.cleanup();
    }
  });

  it("names E_USAGE on the refusal envelope for a --json consumer", async () => {
    const f = fixture("vf-aggregate-json-refusal-");
    try {
      const before = storeSnapshot(f.store);
      const run = await runCli(
        [f.store, "--aggregate", PARENT, "--edit", CHILD_QUIET, "--json"],
        f.home,
      );
      expect(run.exitCode).not.toBeUndefined();
      const envelope = JSON.parse(run.stderr.trim()) as {
        ok: boolean;
        error: { code: string; message: string; suggestion?: string };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe("E_USAGE");
      expect(envelope.error.message).toContain("--aggregate");
      expect(envelope.error.suggestion).toContain("separate call");
      expect(storeSnapshot(f.store)).toEqual(before);
    } finally {
      f.cleanup();
    }
  });

  it("says a parent has no children instead of printing an empty report", async () => {
    const f = fixture("vf-aggregate-childless-");
    try {
      writeTask(f.tasksDir, {
        id: "aggchildless01",
        title: "Childless parent",
        status: "todo",
      });
      const textRun = await runCli(
        [f.store, "--aggregate", "aggchildless01"],
        f.home,
      );
      expect(textRun.exitCode).toBeUndefined();
      expect(textRun.logged.join("\n")).toContain(
        "no children — nothing to aggregate.",
      );
      const jsonRun = await runCli(
        [f.store, "--aggregate", "aggchildless01", "--json"],
        f.home,
      );
      const report = reportOf(jsonRun);
      expect(report.children).toEqual([]);
      expect(report.withResultBlock).toBe(0);
      expect(report.withoutResultBlock).toBe(0);
    } finally {
      f.cleanup();
    }
  });

  it("refuses an unknown parent with the --get vocabulary", async () => {
    const f = fixture("vf-aggregate-missing-");
    try {
      const run = await runCli([f.store, "--aggregate", "nosuchtask0001"], f.home);
      expect(run.exitCode).not.toBeUndefined();
      expect(run.logged.join("\n")).toMatch(/not found/i);
      expect(run.logged.join("\n")).not.toContain("with a result block");
    } finally {
      f.cleanup();
    }
  });

  it("resolves a unique parent prefix, like --get", async () => {
    const f = fixture("vf-aggregate-prefix-");
    try {
      const run = await runCli([f.store, "--aggregate", "aggpar"], f.home);
      expect(run.exitCode).toBeUndefined();
      expect(run.logged.join("\n")).toContain(`${PARENT} — Aggregate parent`);
    } finally {
      f.cleanup();
    }
  });

  it("reads a soft-deleted submit as absent, not as a result", async () => {
    const f = fixture("vf-aggregate-deleted-");
    try {
      writeTask(f.tasksDir, {
        id: "aggdeleted01",
        title: "Child whose block was deleted",
        status: "review",
        links: [{ taskId: PARENT, type: "parent" }],
        comments: [
          {
            ...AGENT_COMMENT(
              "c-del",
              blockComment("**Done.**", DONE_BLOCK),
            ),
            deleted: true,
          },
        ],
      });
      const run = await runCli(
        [f.store, "--aggregate", PARENT, "--json"],
        f.home,
      );
      const report = reportOf(run);
      const deleted = report.children.find((c) => c.id === "aggdeleted01");
      expect(deleted?.block).toBeNull();
      expect(deleted?.note).toContain("no comments yet");
      expect(report.withResultBlock).toBe(2);
    } finally {
      f.cleanup();
    }
  });
});
