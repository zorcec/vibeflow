import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logout } from "../../../src/auth/logout.js";
import {
  readProjectPointer,
  writeProjectPointer,
} from "../../../src/auth/project-pointer.js";
import {
  readCredential,
  writeCredential,
} from "../../../src/auth/credentials.js";

/**
 * Ticket jqo1ywl9m2g6yfrdd0bfnh69: `auth logout` read only the cwd's
 * pointer. `resolveProjectAuth` (ADR-0005) walks up like git, so in a
 * subdirectory of a linked project `kanban`/`tasks`/`auth status` resolved
 * online on the enclosing project's board while `auth logout` answered
 * "not linked — nothing to log out" and cleared nothing. Logout now resolves
 * the same enclosing project.
 */
describe("logout resolves the enclosing linked project (jqo1ywl9m2g6yfrdd0bfnh69)", () => {
  const API_URL = "https://app.vibeflow.tools";
  const TOKEN = "vbf_pat_logout_walkup_unit";
  const POINTER = { apiUrl: API_URL, id: "board-1" };

  let home: string;
  let root: string;
  let nested: string;

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), "vibeflow-logout-home-"));
    root = mkdtempSync(join(tmpdir(), "vibeflow-logout-root-"));
    nested = join(root, "demo-board");
    mkdirSync(nested, { recursive: true });
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await writeCredential(API_URL, { token: TOKEN, workspaceId: POINTER.id });
    writeProjectPointer(root, POINTER);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(home, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  });

  it("deletes the credential when run from a subdirectory of a linked project", async () => {
    await logout(nested);
    expect(await readCredential(API_URL)).toBeNull();
    // Default logout keeps the pointer where the link lives.
    expect(readProjectPointer(root)).toEqual(POINTER);
    const logged = vi
      .mocked(console.log)
      .mock.calls.map((c) => String(c[0]))
      .join("\n");
    expect(logged).toMatch(/Logged out/);
    expect(logged).not.toMatch(/not linked/i);
    expect(logged).toContain(root);
  });

  it("--unlink from a subdirectory removes the enclosing project's pointer", async () => {
    await logout(nested, { unlink: true });
    expect(await readCredential(API_URL)).toBeNull();
    expect(readProjectPointer(root)).toBeNull();
    const logged = vi
      .mocked(console.log)
      .mock.calls.map((c) => String(c[0]))
      .join("\n");
    expect(logged).toContain(`Removed the board pointer from ${root}.`);
  });

  it("still reports not linked when no ancestor holds a pointer", async () => {
    const orphan = mkdtempSync(join(tmpdir(), "vibeflow-logout-orphan-"));
    try {
      await logout(orphan);
      expect(await readCredential(API_URL)).not.toBeNull();
      const logged = vi
        .mocked(console.log)
        .mock.calls.map((c) => String(c[0]))
        .join("\n");
      expect(logged).toMatch(/not linked/i);
    } finally {
      rmSync(orphan, { recursive: true, force: true });
    }
  });
});
