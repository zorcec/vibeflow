/**
 * CLI e2e — `auth logout` from a subdirectory of a linked project
 * (ticket jqo1ywl9m2g6yfrdd0bfnh69).
 *
 * `resolveProjectAuth` walks up like git (ADR-0005, ticket jnvy30lo), so a
 * directory inside a linked project resolves online on the enclosing
 * project's board — `kanban`, `tasks` and `auth status` all report that
 * board. `auth logout` read only the cwd's pointer, saw none, and answered
 * "not linked — nothing to log out", leaving the credential in place: the
 * project could not be logged out from a subdirectory.
 *
 * Real spawns of the built CLI against temp HOME/project trees; assertions
 * are on the printed answer and the credential/pointer files on disk.
 */
import { describe, it, expect, afterEach } from "vitest";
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
import { spawnCli } from "./mcp-helpers.js";

const API_URL = "https://app.vibeflow.tools";
const TOKEN = "vbf_pat_logout_nested_e2e";

const cleanups: Array<() => void> = [];

function freshDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** A linked project at `root` and a subdirectory `nested/demo-board` inside it. */
function seedLinkedTree(): { home: string; root: string; nested: string } {
  const home = freshDir("logout-nested-home-");
  const root = freshDir("logout-nested-root-");
  const nested = join(root, "demo-board");
  mkdirSync(join(home, ".vibeflow"), { recursive: true });
  mkdirSync(join(root, ".vibeflow"), { recursive: true });
  mkdirSync(nested, { recursive: true });
  writeFileSync(
    join(home, ".vibeflow", "credentials.json"),
    JSON.stringify(
      {
        [API_URL]: {
          token: TOKEN,
          workspaceId: "board-1",
          account: null,
          updatedAt: "2026-12-20T00:00:00.000Z",
        },
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  writeFileSync(
    join(root, ".vibeflow", "settings.json"),
    JSON.stringify({ workspace: { apiUrl: API_URL, id: "board-1" } }, null, 2),
  );
  return { home, root, nested };
}

function readCredentials(home: string): Record<string, unknown> {
  const path = join(home, ".vibeflow", "credentials.json");
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
}

function readSettings(root: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(root, ".vibeflow", "settings.json"), "utf-8"),
  ) as Record<string, unknown>;
}

// No backend exists for this unit of work: skip the startup settings refresh
// so the child stays offline and deterministic.
const NO_REFRESH = {
  VIBEFLOW_API_URL: API_URL,
  VIBEFLOW_CLI_SKIP_REFRESH: "1",
};

describe("auth logout resolves the enclosing linked project (jqo1ywl9m2g6yfrdd0bfnh69)", () => {
  it("clears the credential from a subdirectory instead of answering 'not linked'", async () => {
    const { home, root, nested } = seedLinkedTree();

    const res = await spawnCli(["auth", "logout"], {
      cwd: nested,
      home,
      env: NO_REFRESH,
    });

    expect(res.code).toBe(0);
    expect(res.stdout).toContain("Logged out");
    expect(res.stdout).not.toMatch(/not linked/i);
    expect(readCredentials(home)[API_URL]).toBeUndefined();
    // Default logout keeps the pointer (ADR-0005: a pointer without a
    // credential refuses; --unlink is the local-mode exit).
    expect(readSettings(root).workspace).toEqual({
      apiUrl: API_URL,
      id: "board-1",
    });
  });

  it("--unlink from the subdirectory removes the enclosing project's pointer", async () => {
    const { home, root, nested } = seedLinkedTree();

    const res = await spawnCli(["auth", "logout", "--unlink"], {
      cwd: nested,
      home,
      env: NO_REFRESH,
    });

    expect(res.code).toBe(0);
    expect(res.stdout).toContain("Logged out. Now operating in local mode.");
    expect(res.stdout).toContain(root);
    expect(readCredentials(home)[API_URL]).toBeUndefined();
    expect(readSettings(root).workspace).toBeUndefined();
  });
});
