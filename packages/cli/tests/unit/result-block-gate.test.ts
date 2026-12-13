/**
 * THE RESULT BLOCK ON THE SUBMIT ACT (workflow §12.1 stage 7; ticket
 * veauupz25n3gg0iyrpw0095m).
 *
 * The worker skill requires a fenced `{done, changed[], blocked, verify}` block
 * in the comment that submits a ticket. Nothing read it, so §12.1 stage 8
 * (`tasks --aggregate`) had nothing to check a claim against. This suite pins
 * the CLI wiring of the reader — the parser's own matrix lives in
 * `packages/shared/src/__tests__/result-block.test.ts`:
 *
 *  - a comment WITH a block submits silently;
 *  - a comment WITHOUT one still submits, and WARNS by name (non-blocking:
 *    a human writing a comment is not submitting machine work);
 *  - a MALFORMED block warns naming the broken field;
 *  - `--require-result-block` turns that warning into a refusal — exit non-zero,
 *    the named code, and the ticket NOT moved (a refusal that wrote anyway
 *    would pass a code-only assertion);
 *  - a blocked-nonempty block is accepted even under the strict flag;
 *  - a Research task is exempt from the strict flag (its .md report is the
 *    artifact).
 *
 * Runs the commander tree in-process (the `cli-json-notices.test.ts` pattern)
 * so the assertions do not need a built `dist/`.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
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

const ID = "resultblock001";

/** A local board with one todo task, git-free (autoCommit off). */
function fixture(prefix: string, opts: { type?: string } = {}) {
  const base = mkdtempSync(join(tmpdir(), prefix));
  const store = join(base, "store");
  const home = join(base, "home");
  const tasksDir = join(store, ".vibeflow", "tasks", "2026-01-01");
  mkdirSync(tasksDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(store, ".vibeflow", "settings.json"),
    JSON.stringify({
      autoCommit: false,
      autoComment: false,
      requireVerifyBeforeReview: false,
      createBranch: false,
    }),
    "utf-8",
  );
  writeFileSync(
    join(tasksDir, `${ID}.json`),
    JSON.stringify(
      {
        id: ID,
        title: "Result block target",
        description: "",
        status: "todo",
        ...(opts.type ? { type: opts.type } : {}),
        created: "2026-01-01T00:00:00.000Z",
        updated: "2026-01-01T00:00:00.000Z",
        comments: [],
        files: [],
        tags: [],
      },
      null,
      2,
    ),
    "utf-8",
  );
  return {
    base,
    store,
    home,
    taskFile: join(tasksDir, `${ID}.json`),
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

function statusOf(taskFile: string): string {
  return (JSON.parse(readFileSync(taskFile, "utf-8")) as { status: string })
    .status;
}

const GOOD_BLOCK = [
  "```json",
  '{ "done": true, "changed": ["packages/cli/src/index.ts"], "blocked": null, "verify": "pass" }',
  "```",
].join("\n");

/** `tasks <store> --edit <id> --set-status review …` — the store is positional. */
const review = (store: string, extra: string[]): string[] => [
  store,
  "--edit",
  ID,
  "--set-status",
  "review",
  ...extra,
];

describe("tasks --set-status review × the result block", () => {
  it("submits silently when the comment carries a block", async () => {
    const f = fixture("vf-block-present-");
    try {
      const run = await runCli(
        review(f.store, ["--comment", `**Done.** Tests green.\n\n${GOOD_BLOCK}`]),
        f.home,
      );
      expect(run.exitCode).toBeUndefined();
      expect(run.logged.join("\n")).not.toContain("result block");
      expect(statusOf(f.taskFile)).toBe("review");
    } finally {
      f.cleanup();
    }
  });

  it("WARNS by name without blocking when the block is absent", async () => {
    const f = fixture("vf-block-absent-");
    try {
      const run = await runCli(
        review(f.store, ["--comment", "**Done.** Changed index.ts, suite green."]),
        f.home,
      );
      const text = run.logged.join("\n");
      expect(run.exitCode).toBeUndefined();
      expect(text).toContain("⚠ No result block found in this comment");
      expect(text).toContain('"changed"');
      // The submit still happened: the warning is not a gate.
      expect(statusOf(f.taskFile)).toBe("review");
    } finally {
      f.cleanup();
    }
  });

  it("WARNS naming the broken field when the block is malformed", async () => {
    const f = fixture("vf-block-malformed-");
    try {
      const run = await runCli(
        review(f.store, [
          "--comment",
          [
            "**Done.**",
            "```json",
            '{ "done": true, "changed": ["a.ts"], "blocked": null }',
            "```",
          ].join("\n"),
        ]),
        f.home,
      );
      const text = run.logged.join("\n");
      expect(text).toContain("The result block is not usable");
      expect(text).toContain("`verify` is missing");
      expect(statusOf(f.taskFile)).toBe("review");
    } finally {
      f.cleanup();
    }
  });

  it("REFUSES with --require-result-block and moves nothing", async () => {
    const f = fixture("vf-block-strict-");
    try {
      const run = await runCli(
        review(f.store, [
          "--comment",
          "**Done.** Changed index.ts.",
          "--require-result-block",
        ]),
        f.home,
      );
      expect(run.exitCode).not.toBeUndefined();
      expect(run.logged.join("\n")).toContain("✗ No result block found");
      expect(statusOf(f.taskFile)).toBe("todo");
    } finally {
      f.cleanup();
    }
  });

  it("names the code on stderr for a --json consumer", async () => {
    const f = fixture("vf-block-strict-json-");
    try {
      const run = await runCli(
        review(f.store, [
          "--comment",
          "**Done.** Changed index.ts.",
          "--require-result-block",
          "--json",
        ]),
        f.home,
      );
      expect(run.exitCode).not.toBeUndefined();
      const envelope = JSON.parse(run.stderr.trim()) as {
        ok: boolean;
        error: { code: string; message: string };
      };
      expect(envelope.ok).toBe(false);
      expect(envelope.error.code).toBe("RESULT_BLOCK_MISSING");
      expect(envelope.error.message).toContain("required shape");
      expect(statusOf(f.taskFile)).toBe("todo");
    } finally {
      f.cleanup();
    }
  });

  it("accepts a blocked-nonempty block under the strict flag", async () => {
    const f = fixture("vf-block-strict-blocked-");
    try {
      const run = await runCli(
        review(f.store, [
          "--comment",
          [
            "**Partial.** Waiting on a decision.",
            "```json",
            JSON.stringify({
              done: false,
              changed: ["packages/cli/src/index.ts"],
              blocked: "Need an owner decision on the schema.",
              verify: "cannot",
            }),
            "```",
          ].join("\n"),
          "--require-result-block",
        ]),
        f.home,
      );
      expect(run.exitCode).toBeUndefined();
      expect(run.logged.join("\n")).not.toContain("result block");
      expect(statusOf(f.taskFile)).toBe("review");
    } finally {
      f.cleanup();
    }
  });

  it("exempts a Research task — its .md report is the artifact", async () => {
    const f = fixture("vf-block-research-", { type: "Research" });
    try {
      // The report must be REAL, or gate 5 refuses first and this test would
      // never reach the block check it exists to prove.
      const reportPath = join(f.base, "findings.md");
      writeFileSync(reportPath, "# Findings\n\nThe answer is in the report.", "utf-8");
      const run = await runCli(
        review(f.store, [
          "--comment",
          "**Report attached.** Findings in findings.md.",
          "--report-file",
          reportPath,
          "--require-result-block",
        ]),
        f.home,
      );
      const text = run.logged.join("\n");
      expect(text).not.toContain("result block");
      expect(text).not.toContain("report file");
      // Submitted with no block, under the strict flag: exempt, not refused.
      expect(run.exitCode).toBeUndefined();
      expect(statusOf(f.taskFile)).toBe("review");
    } finally {
      f.cleanup();
    }
  });
});
