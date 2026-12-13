/**
 * `agents run --worktree` — the CLI WIRING of the per-agent worktree (workflow
 * §12.1 stage 6; ticket qi9w7mmr9426pixz94ajd50v).
 *
 * `core/agents/worktree.ts` is pinned against REAL git in
 * `agent-worktree.test.ts` (two agents, two trees, no shared edits). This suite
 * pins the other half — that the command actually calls it, prints the path, and
 * refuses the combinations that would make the flag a lie:
 *
 *  - `--worktree` without `--name` is refused (a tree per `cli-<pid>` is litter,
 *    not isolation) — and creates nothing;
 *  - `--worktree` + `--worktree-clean` is refused;
 *  - `--worktree` creates the tree BEFORE the socket, so a board that is not
 *    listening leaves the agent with its tree and the operator with the path;
 *  - `--worktree-clean` needs NO board at all (no socket is opened), refuses a
 *    dirty tree, and keeps the branch.
 *
 * The attach is pointed at a port that nothing listens on, so every run that
 * reaches it fails fast and deterministically with ECONNREFUSED instead of
 * depending on whatever else is running on this machine.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Command } from "commander";
import { getFreePort } from "../ports.js";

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

type Captured = { stdout: string; stderr: string; exitCode: number | undefined };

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

/**
 * `VIBEFLOW_PROJECT_DIR` is the project-root seam (`resolveProjectRoot`), so the
 * command can be pointed at the fixture WITHOUT `process.chdir` — which the
 * threads pool forbids ("process.chdir() is not supported in workers").
 */
async function runAgents(args: string[], projectDir: string, home: string): Promise<Captured> {
  const previous = {
    stdout: process.stdout.write.bind(process.stdout),
    stderr: process.stderr.write.bind(process.stderr),
    exitCode: process.exitCode,
    home: process.env.HOME,
    projectDir: process.env.VIBEFLOW_PROJECT_DIR,
  };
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
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  process.exitCode = undefined;
  process.env.HOME = home;
  process.env.VIBEFLOW_PROJECT_DIR = projectDir;
  try {
    const program = createProgram();
    await program.parseAsync(["agents", "run", ...args], { from: "user" });
    await settle(() => stdout.length + stderr.length);
    return { stdout, stderr, exitCode: process.exitCode };
  } finally {
    logSpy.mockRestore();
    (process.stdout.write as unknown) = previous.stdout;
    (process.stderr.write as unknown) = previous.stderr;
    process.exitCode = previous.exitCode;
    if (previous.projectDir === undefined) delete process.env.VIBEFLOW_PROJECT_DIR;
    else process.env.VIBEFLOW_PROJECT_DIR = previous.projectDir;
    if (previous.home === undefined) delete process.env.HOME;
    else process.env.HOME = previous.home;
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/**
 * A real repo with one commit and a project config pointing the attach at a port
 * nothing listens on — so "the board is not there" is deterministic.
 */
async function fixture(prefix: string, opts: { gitRepo?: boolean } = {}) {
  const base = mkdtempSync(join(tmpdir(), prefix));
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  if (opts.gitRepo !== false) {
    git(base, "init", "-b", "main");
    writeFileSync(join(base, "README.md"), "# checkout\n", "utf-8");
    git(base, "add", "README.md");
    git(base, "commit", "-m", "init");
  }
  const port = await getFreePort();
  mkdirSync(join(base, ".vibeflow"), { recursive: true });
  writeFileSync(
    join(base, ".vibeflow", "config.json"),
    JSON.stringify({ port, stream: false, streamInput: undefined }),
    "utf-8",
  );
  return {
    base,
    home,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

const tree = (base: string) => join(base, ".vibeflow", "worktrees", "ana");

describe("agents run --worktree", () => {
  let f: Awaited<ReturnType<typeof fixture>>;

  beforeEach(async () => {
    f = await fixture("vf-run-wt-");
  });

  afterEach(() => {
    f.cleanup();
  });

  it("refuses --worktree without --name, and creates nothing", async () => {
    const run = await runAgents(["--worktree"], f.base, f.home);
    expect(run.exitCode).not.toBeUndefined();
    expect(run.stderr).toContain("--worktree needs --name");
    expect(existsSync(tree(f.base))).toBe(false);
  });

  it("refuses --worktree together with --worktree-clean", async () => {
    const run = await runAgents(
      ["--name", "Ana", "--worktree", "--worktree-clean"],
      f.base,
      f.home,
    );
    expect(run.exitCode).not.toBeUndefined();
    expect(run.stderr).toContain("not both");
    expect(existsSync(tree(f.base))).toBe(false);
  });

  it("creates the agent's tree and prints the path BEFORE the attach", async () => {
    const run = await runAgents(["--name", "Ana", "--worktree"], f.base, f.home);
    // The project opted out of streaming, so this run REFUSES before it opens
    // any socket (deterministic: no ws, no port, nothing to race) …
    expect(run.exitCode).not.toBeUndefined();
    expect(run.stderr).toContain("opted out");
    // … and the tree is there anyway, because it is not the socket's business.
    expect(existsSync(join(tree(f.base), "README.md"))).toBe(true);
    expect(git(tree(f.base), "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe(
      "agent/ana",
    );
    expect(run.stdout).toContain(
      "worktree: .vibeflow/worktrees/ana · branch agent/ana · created · cd .vibeflow/worktrees/ana",
    );
  });

  it("refuses by name when the project is not a git repo", async () => {
    const plain = await fixture("vf-run-wt-norepo-", { gitRepo: false });
    try {
      const run = await runAgents(["--name", "Ana", "--worktree"], plain.base, plain.home);
      expect(run.exitCode).not.toBeUndefined();
      expect(run.stderr).toContain("not a git repository");
      expect(existsSync(tree(plain.base))).toBe(false);
    } finally {
      plain.cleanup();
    }
  });
});

describe("agents run --worktree-clean", () => {
  it("removes the tree, keeps the branch, and opens no socket", async () => {
    const f = await fixture("vf-run-wt-clean-");
    try {
      const created = await runAgents(["--name", "Ana", "--worktree"], f.base, f.home);
      expect(created.stdout).toContain("worktree:");
      expect(existsSync(tree(f.base))).toBe(true);

      const cleaned = await runAgents(
        ["--name", "Ana", "--worktree-clean"],
        f.base,
        f.home,
      );
      expect(cleaned.exitCode).toBeUndefined();
      expect(cleaned.stdout).toContain("removed · branch agent/ana kept for review");
      // No attach: cleaning is a standalone act.
      expect(cleaned.stderr).not.toContain("stream closed");
      expect(existsSync(tree(f.base))).toBe(false);
      expect(
        git(f.base, "rev-parse", "--verify", "--quiet", "refs/heads/agent/ana").trim(),
      ).not.toBe("");
    } finally {
      f.cleanup();
    }
  });

  it("refuses a tree with uncommitted work and names --force", async () => {
    const f = await fixture("vf-run-wt-clean-dirty-");
    try {
      await runAgents(["--name", "Ana", "--worktree"], f.base, f.home);
      writeFileSync(join(tree(f.base), "wip.txt"), "half done\n", "utf-8");

      const refused = await runAgents(
        ["--name", "Ana", "--worktree-clean"],
        f.base,
        f.home,
      );
      expect(refused.exitCode).not.toBeUndefined();
      expect(refused.stderr).toContain("--force");
      expect(readFileSync(join(tree(f.base), "wip.txt"), "utf-8")).toBe("half done\n");
    } finally {
      f.cleanup();
    }
  });
});
