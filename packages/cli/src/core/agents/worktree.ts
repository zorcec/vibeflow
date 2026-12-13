/**
 * A WORKER'S OWN WORKTREE — the cheap half of "two agents do not share a tree"
 * (workflow §12.1 stage 6, §12.2 "two workers on the same files"; ticket
 * qi9w7mmr9426pixz94ajd50v).
 *
 * The workflow promises stage 6 that a worker "works in ITS OWN worktree/branch"
 * and §12.2 says the prevention of two workers overwriting each other is
 * "enforced cheaply: a worker runs in its own git worktree". Nothing built it,
 * so two agents started from one checkout shared one tree — the documented
 * failure, and the first thing an owner does when trying two agents.
 *
 * WHAT THIS DOES: `agents run --worktree` asks for
 * `.vibeflow/worktrees/<agent-slug>` on branch `agent/<agent-slug>`, created
 * from the checkout's HEAD with `git worktree add`, and prints the path. The
 * conversation the operator keeps running stays where it is; the PATH is what a
 * worker `cd`s into. The tree exists even when the attach then fails, because a
 * failed socket is not a reason to leave the agent treeless.
 *
 * WHAT IT REFUSES, BY NAME:
 *  - a directory that is not a git repository (`WORKTREE_NOT_A_REPO`) — there is
 *    nothing to branch from, and "work in a shared tree" is the bug;
 *  - a path already OWNED BY ANOTHER AGENT (`WORKTREE_OWNED_BY_ANOTHER`), naming
 *    the owner and whether it has uncommitted work. It never re-uses, moves or
 *    deletes it: someone else's WIP is not ours to touch;
 *  - a path that exists but is not a git worktree (`WORKTREE_PATH_NOT_A_TREE`):
 *    a stray directory is not a tree, and silently `git worktree add`-ing over
 *    it would either fail confusingly or hide what is in it.
 *
 * WHAT IT NEVER DOES: delete uncommitted work. Reuse of the agent's OWN tree is
 * silent and non-destructive (a returning agent finds its WIP intact); removal
 * is an explicit act (`--worktree-clean`), and `git worktree remove` refuses a
 * dirty tree unless `--force` says "yes, delete my uncommitted work".
 *
 * NOT A VCS ABSTRACTION. It shells out to `git` and reads `git status`; the
 * branch it leaves behind is the artifact a human reviews. Nothing here writes
 * the task store, and the (small) bookkeeping file it keeps is a WORKTREE
 * OWNERSHIP record, not board state: `.vibeflow/worktrees/owners.json`.
 *
 * PROVISIONAL (recorded on the ticket, not decided here):
 *  - BRANCH NAME: `agent/<slug>` is a guess. Options: `<agent>/<ticket-id>`,
 *    `wf/<slug>`, or the ticket's own `--branch` when one was set at claim time.
 *    One constant (`agentWorktreeBranch`) is the whole cost of overturning it.
 *  - PRUNE POLICY: a removed worktree's BRANCH is kept (a green submit leaves
 *    its branch, which is what a human reviews). Whether to prune merged agent
 *    branches on their own, or delete the branch in the same act, is not decided
 *    here — so nothing is ever deleted silently.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { agentNameKey } from "@vibeflow-tools/shared";
import { gitEnvWithCleanLocation } from "../git-env.js";

/** Where worktrees live, relative to the project root. One place, printed in every message. */
export const WORKTREES_DIR = join(".vibeflow", "worktrees");

/** The ownership record. Board state lives in the task store; this is git bookkeeping. */
const OWNERS_FILE = "owners.json";

/**
 * The branch an agent's worktree is created on.
 *
 * PROVISIONAL: the branch NAME is the owner's call (see the module docstring).
 * Derived from the same slug as the path so the two cannot disagree about who
 * owns what, and kept in ONE function so a different convention is a one-line
 * change plus the tests that name it.
 */
export function agentWorktreeBranch(agent: string): string {
  return `agent/${agentWorktreeSlug(agent)}`;
}

/**
 * The path segment for an agent name: lower-cased, runs of anything that is not
 * a path-safe character collapsed to `-`.
 *
 * Two DIFFERENT names can share a slug (`Ana B` and `ana-b` both become
 * `ana-b`). That collision is not resolved by hashing the name away — it is
 * REFUSED at creation by the ownership record, which stores the exact name the
 * operator typed. A silent share is the one outcome §12.2 forbids.
 */
export function agentWorktreeSlug(agent: string): string {
  const key = agentNameKey(agent);
  const slug = key
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  // A name that slugifies to nothing (e.g. "***") still needs a usable segment.
  return slug === "" ? "agent" : slug;
}

/** Absolute path of an agent's worktree inside `projectDir`. */
export function agentWorktreePath(projectDir: string, agent: string): string {
  return join(resolve(projectDir), WORKTREES_DIR, agentWorktreeSlug(agent));
}

export type WorktreeRefusalCode =
  | "WORKTREE_NOT_A_REPO"
  | "WORKTREE_OWNED_BY_ANOTHER"
  | "WORKTREE_PATH_NOT_A_TREE"
  | "WORKTREE_CREATE_FAILED"
  | "WORKTREE_REMOVE_REFUSED";

export interface WorktreeRefusal {
  ok: false;
  code: WorktreeRefusalCode;
  message: string;
  suggestion: string;
}

export interface WorktreeReady {
  ok: true;
  /** Absolute path the worker should `cd` into. */
  path: string;
  branch: string;
  /** True when this call created it; false when the agent's own tree was reused. */
  created: boolean;
  /** Uncommitted changes found in a REUSED tree — reported, never discarded. */
  dirtyFiles: number;
}

export type WorktreeResult = WorktreeReady | WorktreeRefusal;

interface GitOutcome {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** The one process boundary, injected so tests can be real git without a shell. */
export type GitRunner = (cwd: string, args: string[]) => GitOutcome;

export const execGit: GitRunner = (cwd, args) => {
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf-8",
      // Clean location: a GIT_DIR/GIT_WORK_TREE leaked from an enclosing hook
      // (the pre-commit hook runs the suite) must not point these commands at
      // another repository — the same rule `core/git.ts` follows.
      env: gitEnvWithCleanLocation(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, stdout: stdout ?? "", stderr: "" };
  } catch (err) {
    // Node folds the captured stderr into the error message; nothing is lost.
    return {
      ok: false,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
};

interface WorktreeOwners {
  [slug: string]: {
    /** The EXACT agent name that owns this tree (not the slug). */
    agent: string;
    branch: string;
    path: string;
    createdAt: string;
  };
}

/** The ownership record, or `{}` when it is absent/unreadable (nothing is lost). */
function readOwners(projectDir: string): WorktreeOwners {
  const file = join(resolve(projectDir), WORKTREES_DIR, OWNERS_FILE);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as WorktreeOwners;
  } catch {
    return {};
  }
}

/** Write the ownership record atomically (tmp + rename), creating its directory. */
function writeOwners(projectDir: string, owners: WorktreeOwners): void {
  const dir = join(resolve(projectDir), WORKTREES_DIR);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, OWNERS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(owners, null, 2)}\n`, "utf-8");
  renameSync(tmp, file);
}

/**
 * Keep the trees out of the project's own history.
 *
 * The parent's `.gitignore` may or may not name `.vibeflow/worktrees`; this file
 * makes it true regardless, because a worktree nested inside a working tree
 * reads as a stray gitlink and is exactly the kind of thing a `git add -A` sweeps
 * into someone's commit.
 */
function ensureIgnored(projectDir: string): void {
  const dir = join(resolve(projectDir), WORKTREES_DIR);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, ".gitignore");
  if (existsSync(file)) return;
  // `*` and nothing else: a `!.gitignore` exception would leave the directory
  // itself showing as an untracked entry in the checkout (`?? .vibeflow/`),
  // which is the thing this file exists to prevent. The file is generated, so
  // it does not need to be committed either.
  writeFileSync(file, "*\n", "utf-8");
}

/** Does this GitRunner see a repository at `cwd`? Returns the toplevel when it does. */
function repoToplevel(git: GitRunner, cwd: string): string | null {
  const inside = git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.stdout.trim() !== "true") return null;
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  const toplevel = top.stdout.trim();
  return top.ok && toplevel !== "" ? toplevel : null;
}

/**
 * Is `path` a git WORKTREE (not merely a directory inside a repository)?
 *
 * A plain `git -C <dir> rev-parse` answers for any directory inside a repo, so
 * a stray folder under the checkout would read as a tree on the checkout's
 * branch — and then be "reused" as somebody's worktree. Two facts settle it: a
 * linked worktree carries a `.git` FILE at its root, and its own toplevel is
 * itself.
 */
function isWorktree(git: GitRunner, path: string): boolean {
  if (!existsSync(join(path, ".git"))) return false;
  const top = git(path, ["rev-parse", "--show-toplevel"]);
  return top.ok && resolve(top.stdout.trim()) === resolve(path);
}

/** The branch a path is currently on, or null when it is not a worktree. */
function currentBranch(git: GitRunner, path: string): string | null {
  if (!isWorktree(git, path)) return null;
  const head = git(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = head.stdout.trim();
  return head.ok && branch !== "" && branch !== "HEAD" ? branch : null;
}

/** Uncommitted paths (tracked edits + untracked files) in a worktree. */
function dirtyFiles(git: GitRunner, path: string): number {
  const status = git(path, ["status", "--porcelain"]);
  if (!status.ok) return 0;
  return status.stdout.split("\n").filter((line) => line.trim() !== "").length;
}

/**
 * git's OWN words out of a failed child process.
 *
 * `execFileSync` throws an error whose message is `Command failed: git …` and
 * THEN the stderr git wrote. Reporting the first line tells the operator which
 * command ran, which they already know — the useful part is the line git wrote
 * after it ("contains modified or untracked files, use --force to delete it").
 */
function gitReason(stderr: string): string {
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const detail = lines.slice(1).join(" ");
  return detail !== "" ? detail : (lines[0] ?? "unknown error");
}

function notARepo(projectDir: string): WorktreeRefusal {
  return {
    ok: false,
    code: "WORKTREE_NOT_A_REPO",
    message: `${projectDir} is not a git repository, so there is no branch to give this agent its own tree on.`,
    suggestion:
      "Run `git init` (and make a first commit) in the project root, or drop --worktree to work in the shared checkout — knowing two agents will then share one tree.",
  };
}

/**
 * Ensure `agent` has its OWN worktree, creating it when needed.
 *
 * Idempotent by design: an agent that comes back finds its tree, its branch and
 * its uncommitted work intact (reported as `dirtyFiles`, never discarded). Two
 * agents in one project therefore cannot land in one tree.
 */
export function ensureAgentWorktree(
  deps: { git?: GitRunner; now?: () => string },
  input: { projectDir: string; agent: string },
): WorktreeResult {
  const git = deps.git ?? execGit;
  const now = deps.now ?? (() => new Date().toISOString());
  const projectDir = resolve(input.projectDir);
  const toplevel = repoToplevel(git, projectDir);
  if (toplevel === null) return notARepo(projectDir);

  const path = agentWorktreePath(projectDir, input.agent);
  const branch = agentWorktreeBranch(input.agent);
  const owners = readOwners(projectDir);
  const slug = agentWorktreeSlug(input.agent);
  const owner = owners[slug];

  // ── The path is taken: whose is it? ──────────────────────────────────────
  if (existsSync(path)) {
    const theirs = currentBranch(git, path);
    if (theirs === null) {
      return {
        ok: false,
        code: "WORKTREE_PATH_NOT_A_TREE",
        message: `${path} already exists but is not a git worktree.`,
        suggestion:
          "Move or delete that directory yourself, or give this agent another name — nothing was created and nothing in it was touched.",
      };
    }
    const ownedByThisAgent =
      agentNameKey(owner?.agent ?? "") === agentNameKey(input.agent) &&
      owner !== undefined
        ? true
        : // No ownership record (a tree made by hand, or by an older build):
          // the branch name is the only evidence, so it is what decides.
          theirs === branch && owner === undefined;
    const dirty = dirtyFiles(git, path);
    if (!ownedByThisAgent) {
      const holder = owner?.agent ?? theirs;
      return {
        ok: false,
        code: "WORKTREE_OWNED_BY_ANOTHER",
        message: `The worktree at ${path} belongs to "${holder}" (branch ${theirs}${
          dirty > 0 ? `, ${dirty} uncommitted file${dirty === 1 ? "" : "s"}` : ""
        }) — not to "${input.agent}".`,
        suggestion: `Two agents in one tree is the failure this prevents. Use another agent name, or — if that tree is finished with — \`vibeflow agents run --worktree-clean --name "${holder}"\`, which refuses to delete its uncommitted work unless you add --force.`,
      };
    }
    // This agent's OWN tree: reuse it, report the WIP, touch nothing.
    owners[slug] = {
      agent: input.agent,
      branch: theirs,
      path,
      createdAt: owner?.createdAt ?? now(),
    };
    writeOwners(projectDir, owners);
    return { ok: true, path, branch: theirs, created: false, dirtyFiles: dirty };
  }

  // ── Create it ────────────────────────────────────────────────────────────
  ensureIgnored(projectDir);
  const branchExists = git(toplevel, [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/heads/${branch}`,
  ]).ok;
  const add = branchExists
    ? // Re-attach a branch this agent already owns (its earlier tree was
      // removed). Never `-B`: resetting a branch would drop commits.
      git(toplevel, ["worktree", "add", path, branch])
    : git(toplevel, ["worktree", "add", path, "-b", branch]);
  if (!add.ok) {
    return {
      ok: false,
      code: "WORKTREE_CREATE_FAILED",
      message: `git worktree add failed for ${path}: ${gitReason(add.stderr)}`,
      suggestion:
        "Check `git worktree list` for a stale registration of that path (`git worktree prune` clears one), then retry — nothing was written to the task store.",
    };
  }
  owners[slug] = { agent: input.agent, branch, path, createdAt: now() };
  writeOwners(projectDir, owners);
  return { ok: true, path, branch, created: true, dirtyFiles: 0 };
}

/**
 * Remove an agent's worktree — EXPLICITLY, and never by surprise.
 *
 * `git worktree remove` refuses a tree with uncommitted changes; that refusal is
 * forwarded verbatim (with `--force` named as the deliberate override), so the
 * only way uncommitted work disappears is an operator saying so. The BRANCH is
 * left behind in every case: a green submit's branch is what a human reviews,
 * and deleting it belongs to a prune policy nobody has decided yet.
 */
export function removeAgentWorktree(
  deps: { git?: GitRunner },
  input: { projectDir: string; agent: string; force?: boolean },
): WorktreeResult {
  const git = deps.git ?? execGit;
  const projectDir = resolve(input.projectDir);
  const toplevel = repoToplevel(git, projectDir);
  if (toplevel === null) return notARepo(projectDir);

  const path = agentWorktreePath(projectDir, input.agent);
  const branch = agentWorktreeBranch(input.agent);
  const owners = readOwners(projectDir);
  const slug = agentWorktreeSlug(input.agent);

  if (!existsSync(path)) {
    // Nothing to remove is a SUCCESS, not a refusal: the caller's intent ("this
    // tree should be gone") already holds. The stale record, if any, goes.
    if (owners[slug]) {
      delete owners[slug];
      writeOwners(projectDir, owners);
    }
    return { ok: true, path, branch, created: false, dirtyFiles: 0 };
  }

  const dirty = dirtyFiles(git, path);
  const removed = git(toplevel, [
    "worktree",
    "remove",
    ...(input.force === true ? ["--force"] : []),
    path,
  ]);
  if (!removed.ok) {
    return {
      ok: false,
      code: "WORKTREE_REMOVE_REFUSED",
      message: `git refused to remove ${path}: ${gitReason(removed.stderr)}`,
      suggestion:
        dirty > 0
          ? `The tree has ${dirty} uncommitted file${dirty === 1 ? "" : "s"} — commit or stash them, or add --force to delete that work on purpose. Nothing was removed.`
          : "Nothing was removed. Check `git worktree list` and remove the registration by hand if it is stale.",
    };
  }
  if (owners[slug]) {
    delete owners[slug];
    writeOwners(projectDir, owners);
  }
  return {
    ok: true,
    path,
    branch,
    created: false,
    dirtyFiles: dirty,
  };
}

/** The line an operator reads after `--worktree`: the path, and what to do with it. */
export function worktreeLine(result: WorktreeReady, projectDir: string): string {
  const shown = relative(resolve(projectDir), result.path) || result.path;
  const state = result.created
    ? "created"
    : result.dirtyFiles > 0
      ? `reused (${result.dirtyFiles} uncommitted file${result.dirtyFiles === 1 ? "" : "s"} kept)`
      : "reused";
  return `worktree: ${shown} · branch ${result.branch} · ${state} · cd ${shown}`;
}
