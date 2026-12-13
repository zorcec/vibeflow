/**
 * A WORKER'S OWN WORKTREE (workflow §12.1 stage 6, §12.2 "two workers on the
 * same files"; ticket qi9w7mmr9426pixz94ajd50v).
 *
 * The workflow promises "a worker works in ITS OWN worktree/branch" and says the
 * prevention of two workers overwriting each other is "a worker runs in its own
 * git worktree". Nothing built it, so two agents from one checkout shared one
 * tree — the documented failure, and the first thing an owner tries.
 *
 * These tests use REAL git in a temp directory: a worktree is a git fact, and a
 * mocked `git` would prove only that the mock was called. What is pinned:
 *
 *  - a per-agent path and branch, created from the checkout's HEAD;
 *  - two agents in ONE checkout land in TWO trees and cannot see each other's
 *    edits (the ticket's proof);
 *  - a returning agent reuses its own tree with its uncommitted work intact,
 *    while a path that belongs to ANOTHER agent is refused BY NAME and left
 *    untouched — including the slug collision (`Ana B` vs `ana-b`);
 *  - nothing is deleted silently: removal refuses a dirty tree unless `--force`,
 *    and the branch survives either way (a green submit's branch is what a human
 *    reviews);
 *  - the trees stay out of the parent's `git status`, so no `git add -A` sweeps
 *    another agent's checkout into a commit.
 */
import { describe, it, expect } from "vitest";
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
import { gitEnvWithCleanLocation } from "../../src/core/git-env.js";
import {
  agentWorktreeBranch,
  agentWorktreePath,
  agentWorktreeSlug,
  ensureAgentWorktree,
  removeAgentWorktree,
  worktreeLine,
  WORKTREES_DIR,
} from "../../src/core/agents/worktree.js";

// Same clean environment the module's own runner uses. The pre-commit and
// pre-push hooks export GIT_DIR/GIT_WORK_TREE; an inherited GIT_DIR makes
// `git status` inside a WORKTREE resolve `.git/index` against the parent repo
// ("index file open failed: Not a directory"), which is why this suite passed
// alone and failed under the hook. Scrubbed here, not by hoping the environment
// is clean.
function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", ...args],
    {
      cwd,
      encoding: "utf-8",
      env: gitEnvWithCleanLocation(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

/** A real repo with one commit, so `git worktree add` has a HEAD to branch from. */
function repo(prefix: string) {
  const base = mkdtempSync(join(tmpdir(), prefix));
  git(base, "init", "-b", "main");
  writeFileSync(join(base, "README.md"), "# checkout\n", "utf-8");
  git(base, "add", "README.md");
  git(base, "commit", "-m", "init");
  return {
    base,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

const write = (path: string, name: string, text: string): void =>
  writeFileSync(join(path, name), text, "utf-8");

describe("agentWorktreeSlug / branch / path", () => {
  it("slugifies a name into one path-safe segment", () => {
    expect(agentWorktreeSlug("Ana")).toBe("ana");
    expect(agentWorktreeSlug("  Ana  B ")).toBe("ana-b");
    expect(agentWorktreeSlug("Ana/B")).toBe("ana-b");
    expect(agentWorktreeSlug("***")).toBe("agent");
  });

  it("names the branch after the agent and puts the tree under .vibeflow/worktrees", () => {
    expect(agentWorktreeBranch("Ana")).toBe("agent/ana");
    expect(agentWorktreePath("/tmp/project", "Ana")).toBe(
      join("/tmp/project", WORKTREES_DIR, "ana"),
    );
  });
});

describe("ensureAgentWorktree", () => {
  it("refuses a directory that is not a git repository, BY NAME", () => {
    const base = mkdtempSync(join(tmpdir(), "vf-wt-norepo-"));
    try {
      const result = ensureAgentWorktree({}, { projectDir: base, agent: "Ana" });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("unreachable");
      expect(result.code).toBe("WORKTREE_NOT_A_REPO");
      expect(result.message).toContain(base);
      expect(result.suggestion).toContain("git init");
      // Nothing was created.
      expect(existsSync(join(base, WORKTREES_DIR))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("creates the agent's own tree on its own branch, from HEAD", () => {
    const r = repo("vf-wt-create-");
    try {
      const result = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.created).toBe(true);
      expect(result.path).toBe(agentWorktreePath(r.base, "Ana"));
      expect(result.branch).toBe("agent/ana");
      expect(result.dirtyFiles).toBe(0);
      expect(existsSync(join(result.path, "README.md"))).toBe(true);
      // The branch really exists in the checkout, at the checkout's HEAD.
      expect(
        git(r.base, "rev-parse", "--verify", "--quiet", "refs/heads/agent/ana").trim(),
      ).not.toBe("");
      expect(git(result.path, "rev-parse", "HEAD").trim()).toBe(
        git(r.base, "rev-parse", "main").trim(),
      );
      // The checkout itself did NOT move off its branch.
      expect(git(r.base, "rev-parse", "--abbrev-ref", "main").trim()).toBe("main");
    } finally {
      r.cleanup();
    }
  });

  it("TWO agents from ONE checkout land in two trees and cannot see each other's edits", () => {
    const r = repo("vf-wt-two-");
    try {
      const ana = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      const bo = ensureAgentWorktree({}, { projectDir: r.base, agent: "Bo" });
      expect(ana.ok && bo.ok).toBe(true);
      if (!ana.ok || !bo.ok) return;
      expect(ana.path).not.toBe(bo.path);
      expect(ana.branch).not.toBe(bo.branch);

      write(ana.path, "ana-only.txt", "ana\n");
      write(bo.path, "bo-only.txt", "bo\n");
      // Isolation in both directions — the whole point of stage 6.
      expect(existsSync(join(bo.path, "ana-only.txt"))).toBe(false);
      expect(existsSync(join(ana.path, "bo-only.txt"))).toBe(false);
      expect(git(bo.path, "status", "--porcelain").trim()).toBe("?? bo-only.txt");
      // …and the shared checkout saw neither edit.
      expect(git(r.base, "status", "--porcelain").trim()).toBe("");
    } finally {
      r.cleanup();
    }
  });

  it("reuses the agent's OWN tree and keeps its uncommitted work", () => {
    const r = repo("vf-wt-reuse-");
    try {
      const first = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      if (!first.ok) throw new Error(first.message);
      write(first.path, "wip.txt", "half done\n");

      const again = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      expect(again.created).toBe(false);
      expect(again.path).toBe(first.path);
      expect(again.dirtyFiles).toBe(1);
      // The WIP is still there, byte for byte.
      expect(readFileSync(join(first.path, "wip.txt"), "utf-8")).toBe("half done\n");
    } finally {
      r.cleanup();
    }
  });

  it("refuses a path owned by ANOTHER agent, naming the owner, and touches nothing", () => {
    const r = repo("vf-wt-foreign-");
    try {
      // "Ana B" and "ana-b" share the slug `ana-b`: a collision must not become
      // a shared tree.
      const owner = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana B" });
      if (!owner.ok) throw new Error(owner.message);
      write(owner.path, "owners-wip.txt", "not yours\n");

      const intruder = ensureAgentWorktree({}, { projectDir: r.base, agent: "ana-b" });
      expect(intruder.ok).toBe(false);
      if (intruder.ok) return;
      expect(intruder.code).toBe("WORKTREE_OWNED_BY_ANOTHER");
      expect(intruder.message).toContain('"Ana B"');
      expect(intruder.message).toContain("1 uncommitted file");
      // Nothing was created, moved or deleted in the owner's tree.
      expect(readFileSync(join(owner.path, "owners-wip.txt"), "utf-8")).toBe(
        "not yours\n",
      );
      expect(git(owner.path, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe(
        "agent/ana-b",
      );
    } finally {
      r.cleanup();
    }
  });

  it("refuses a path that exists but is not a worktree", () => {
    const r = repo("vf-wt-stray-");
    try {
      const path = agentWorktreePath(r.base, "Ana");
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, "notes.txt"), "a person was here\n", "utf-8");
      const result = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.code).toBe("WORKTREE_PATH_NOT_A_TREE");
      expect(readFileSync(join(path, "notes.txt"), "utf-8")).toBe(
        "a person was here\n",
      );
    } finally {
      r.cleanup();
    }
  });

  it("keeps the trees out of the checkout's git status", () => {
    const r = repo("vf-wt-ignored-");
    try {
      const result = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      if (!result.ok) throw new Error(result.message);
      // The nested tree would otherwise read as a stray gitlink and get swept
      // into someone's `git add -A`.
      expect(git(r.base, "status", "--porcelain").trim()).toBe("");
      expect(
        readFileSync(join(r.base, WORKTREES_DIR, ".gitignore"), "utf-8"),
      ).toContain("*");
    } finally {
      r.cleanup();
    }
  });

  it("re-attaches the agent's existing branch without resetting it", () => {
    const r = repo("vf-wt-branch-");
    try {
      const first = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      if (!first.ok) throw new Error(first.message);
      write(first.path, "kept.txt", "committed work\n");
      git(first.path, "add", "kept.txt");
      git(first.path, "commit", "-m", "work in the agent tree");
      const sha = git(first.path, "rev-parse", "HEAD").trim();
      const removed = removeAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(removed.ok).toBe(true);

      const again = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      expect(again.created).toBe(true);
      // The commit made in the old tree is still on the branch: `-B` would have
      // reset it, and this is exactly the case a re-attach must survive.
      expect(git(again.path, "rev-parse", "HEAD").trim()).toBe(sha);
      expect(existsSync(join(again.path, "kept.txt"))).toBe(true);
    } finally {
      r.cleanup();
    }
  });
});

describe("removeAgentWorktree", () => {
  it("REFUSES to delete uncommitted work, naming --force", () => {
    const r = repo("vf-wt-dirty-remove-");
    try {
      const created = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      if (!created.ok) throw new Error(created.message);
      write(created.path, "wip.txt", "half done\n");

      const refused = removeAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(refused.ok).toBe(false);
      if (refused.ok) return;
      expect(refused.code).toBe("WORKTREE_REMOVE_REFUSED");
      expect(refused.suggestion).toContain("--force");
      expect(refused.suggestion).toContain("1 uncommitted file");
      expect(existsSync(join(created.path, "wip.txt"))).toBe(true);
    } finally {
      r.cleanup();
    }
  });

  it("removes a clean tree and leaves the branch behind", () => {
    const r = repo("vf-wt-clean-remove-");
    try {
      const created = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      if (!created.ok) throw new Error(created.message);
      const removed = removeAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(removed.ok).toBe(true);
      expect(existsSync(created.path)).toBe(false);
      // The branch is what a human reviews: removal never deletes it.
      expect(
        git(r.base, "rev-parse", "--verify", "--quiet", "refs/heads/agent/ana").trim(),
      ).not.toBe("");
      // The worktree registration is gone too (no stale `git worktree list` row).
      expect(git(r.base, "worktree", "list").trim()).not.toContain(created.path);
    } finally {
      r.cleanup();
    }
  });

  it("deletes a dirty tree only with the explicit --force", () => {
    const r = repo("vf-wt-force-remove-");
    try {
      const created = ensureAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      if (!created.ok) throw new Error(created.message);
      write(created.path, "wip.txt", "deleted on purpose\n");
      const forced = removeAgentWorktree(
        {},
        { projectDir: r.base, agent: "Ana", force: true },
      );
      expect(forced.ok).toBe(true);
      expect(forced.ok && forced.dirtyFiles).toBe(1);
      expect(existsSync(created.path)).toBe(false);
    } finally {
      r.cleanup();
    }
  });

  it("treats an absent tree as already removed, and clears the stale record", () => {
    const r = repo("vf-wt-absent-");
    try {
      const absent = removeAgentWorktree({}, { projectDir: r.base, agent: "Ana" });
      expect(absent.ok).toBe(true);
      // Nothing to remove is not an error: the caller's intent already holds.
      expect(absent.ok && absent.created).toBe(false);
    } finally {
      r.cleanup();
    }
  });
});

describe("worktreeLine", () => {
  const ready = {
    ok: true as const,
    path: "/tmp/project/.vibeflow/worktrees/ana",
    branch: "agent/ana",
    created: true,
    dirtyFiles: 0,
  };

  it("names the path, the branch, the state and the cd", () => {
    expect(worktreeLine(ready, "/tmp/project")).toBe(
      "worktree: .vibeflow/worktrees/ana · branch agent/ana · created · cd .vibeflow/worktrees/ana",
    );
  });

  it("says so when it reused a tree WITH uncommitted work", () => {
    const line = worktreeLine(
      { ...ready, created: false, dirtyFiles: 2 },
      "/tmp/project",
    );
    expect(line).toContain("reused (2 uncommitted files kept)");
    const clean = worktreeLine({ ...ready, created: false }, "/tmp/project");
    expect(clean).toContain("· reused ·");
  });
});
