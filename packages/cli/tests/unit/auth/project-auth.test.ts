import fs from "node:fs/promises";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findEnclosingProject,
  resetLegacyTokenWarning,
  resolveProjectAuth,
} from "../../../src/auth/project-auth.js";
import { writeCredential } from "../../../src/auth/credentials.js";
import { writeProjectPointer } from "../../../src/auth/project-pointer.js";
import { getApiUrl } from "../../../src/core/api-url.js";

/**
 * RED PROOF (ticket a93bfdc8): a machine-global credential must never flip
 * a project that declares nothing into online mode.
 *
 * Setup: temp HOME holding a legacy global `~/.vibeflow/token`, plus a
 * temp project dir with NO `.vibeflow/settings.json` pointer. Expected:
 * `getMode(projectDir)` is `"local"`. Today's `getMode()` takes no project
 * and reads only the global token, so this FAILS (returns "saas") until
 * the project-scoped resolution lands.
 */
/** Fixtures this block created, removed per test (mkdtemp is not automatic). */
const created: string[] = [];

describe("findEnclosingProject — a subdirectory belongs to its project (jnvy30lo180ttvxklp0m9vai)", () => {
  const verify = (dir: string) => {
    const root = mkdtempSync(join(tmpdir(), "enclosing-"));
    const nested = join(root, "packages", "cli");
    mkdirSync(join(root, ".vibeflow"), { recursive: true });
    mkdirSync(nested, { recursive: true });
    if (dir === "root") {
      // A REAL pointer — `{}` is not one, and the walk-up must find only what a
      // linked project actually writes.
      writeProjectPointer(root, { apiUrl: "https://app.vibeflow.tools", id: "board-1" });
    }
    created.push(root);
    return { root, nested };
  };

  afterEach(() => {
    for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("returns the ancestor that holds the pointer", () => {
    const { root, nested } = verify("root");
    expect(findEnclosingProject(nested)).toBe(root);
  });

  it("returns null when no ancestor holds one", () => {
    const { nested } = verify("none");
    // /tmp sits above the fixture and has no pointer, so the walk ends empty.
    expect(findEnclosingProject(nested)).toBeNull();
  });

  it("never returns the directory it was given", () => {
    const { root } = verify("root");
    expect(findEnclosingProject(root)).not.toBe(root);
  });

  it("stops the walk at a nested project that carries its own .vibeflow store (jtpq1sf10m3zxl8flrhu14hv)", () => {
    // A frozen demo board nested inside an online repository is its OWN local
    // project: it has its own .vibeflow store and no pointer, so a walk started
    // below it must not climb out into the enclosing project's board pointer.
    const { root } = verify("root");
    const demo = join(root, "demo-board");
    mkdirSync(join(demo, ".vibeflow", "tasks"), { recursive: true });
    expect(findEnclosingProject(join(demo, "sub", "dir"))).toBeNull();
  });

  it("still returns a nested project's OWN pointer when it has one", () => {
    const { root } = verify("root");
    const demo = join(root, "demo-board");
    mkdirSync(join(demo, ".vibeflow"), { recursive: true });
    writeProjectPointer(demo, { apiUrl: "https://app.vibeflow.tools", id: "board-2" });
    expect(findEnclosingProject(join(demo, "sub"))).toBe(demo);
  });
});

describe("red proof: global credential must not hijack a pointer-less project", () => {
  let home: string;
  let projectDir: string;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-red-home-"));
    projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-red-proj-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.resetModules();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.resetModules();
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
  });

  it("project with no pointer reads local despite a global credential", async () => {
    await fs.mkdir(path.join(home, ".vibeflow"), { recursive: true });
    await fs.writeFile(path.join(home, ".vibeflow", "token"), "global-token", {
      mode: 0o600,
    });
    const { getMode } = await import("../../../src/auth/mode.js");
    expect(await getMode(projectDir)).toBe("local");
  });

  it("a nested project with its own .vibeflow store stays local, never inherits the enclosing pointer (jtpq1sf10m3zxl8flrhu14hv)", async () => {
    await fs.mkdir(path.join(home, ".vibeflow"), { recursive: true });
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-nested-root-"));
    const demo = path.join(root, "demo-board");
    await fs.mkdir(path.join(demo, ".vibeflow", "tasks"), { recursive: true });
    writeProjectPointer(root, { apiUrl: getApiUrl(), id: "board-1" });
    try {
      const auth = await resolveProjectAuth(demo);
      expect(auth.mode).toBe("local");
      expect(auth.workspaceId).toBeNull();
      expect(auth.projectDir).toBe(demo);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

/**
 * Multi-board topology: the project pointer picks the board; the stored
 * credential only proves account identity (ADR-0005).
 *
 * The credential store is keyed by apiUrl (ONE entry per host), so two
 * linked projects on two boards of one account share a single credential
 * whose `workspaceId` can name only one of the boards. A `workspaceId`
 * that differs from a project's pointer must NOT unlink that project:
 * the token is account-scoped and valid for both boards.
 */
describe("pointer governs the board; credential proves identity", () => {
  const BOARD_A = "o9qu6m9yr2e6ubpriyhxbfak";
  const BOARD_B = "cj1gtxfec8chwwno2zilj45n";
  const TOKEN = "vbf_pat_multiboard_test_token_abc123";

  let home: string;
  let projectA: string;
  let projectB: string;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-multi-home-"));
    projectA = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-multi-a-"));
    projectB = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-multi-b-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(projectA, { recursive: true, force: true });
    await fs.rm(projectB, { recursive: true, force: true });
  });

  /** One credential (naming BOARD_B) + two pointers on two boards. */
  async function seedTwoProjects(): Promise<string> {
    const apiUrl = getApiUrl();
    await writeCredential(apiUrl, {
      token: TOKEN,
      workspaceId: BOARD_B,
      account: "owner@example.com",
    });
    writeProjectPointer(projectA, { apiUrl, id: BOARD_A });
    writeProjectPointer(projectB, { apiUrl, id: BOARD_B });
    return apiUrl;
  }

  it("a credential naming another board still resolves saas on the pointer's board", async () => {
    await seedTwoProjects();
    const auth = await resolveProjectAuth(projectA);
    expect(auth.mode).toBe("saas");
    expect(auth.unlinked).toBe(false);
    expect(auth.token).toBe(TOKEN);
    expect(auth.workspaceId).toBe(BOARD_A);
    expect(auth.notice).toBeNull();
  });

  it("two projects sharing one credential store each resolve saas on their own board", async () => {
    await seedTwoProjects();
    const [a, b] = await Promise.all([
      resolveProjectAuth(projectA),
      resolveProjectAuth(projectB),
    ]);
    expect(a.mode).toBe("saas");
    expect(a.unlinked).toBe(false);
    expect(a.token).toBe(TOKEN);
    expect(a.workspaceId).toBe(BOARD_A);
    expect(b.mode).toBe("saas");
    expect(b.unlinked).toBe(false);
    expect(b.token).toBe(TOKEN);
    expect(b.workspaceId).toBe(BOARD_B);
  });

  it("a credential with no stored board still resolves saas on the pointer's board", async () => {
    const apiUrl = getApiUrl();
    await writeCredential(apiUrl, { token: TOKEN });
    writeProjectPointer(projectA, { apiUrl, id: BOARD_A });
    const auth = await resolveProjectAuth(projectA);
    expect(auth.mode).toBe("saas");
    expect(auth.unlinked).toBe(false);
    expect(auth.token).toBe(TOKEN);
    expect(auth.workspaceId).toBe(BOARD_A);
    expect(auth.notice).toBeNull();
  });
});

/**
 * Ticket utmnjlcvwsv5ofyy51s6yu5b: the legacy-token notice is a DIAGNOSTIC
 * about this process's credential resolution, so it belongs on stderr.
 *
 * On stdout it broke the README's machine contract — under `--json` stdout is
 * "empty or exactly one JSON document" (README §Machine-readable output) — and
 * it corrupted the MCP stdio transport, whose stdout carries JSON-RPC frames
 * only (src/mcp/stdio.ts). This suite pins the STREAM, not the wording, so a
 * future edit cannot quietly move it back.
 */
describe("legacy global-token notice is a stderr diagnostic", () => {
  let home: string;
  let projectDir: string;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-legacy-notice-home-"));
    projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "vibeflow-legacy-notice-proj-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    resetLegacyTokenWarning();
  });

  afterEach(async () => {
    resetLegacyTokenWarning();
    vi.restoreAllMocks();
    await fs.rm(home, { recursive: true, force: true });
    await fs.rm(projectDir, { recursive: true, force: true });
  });

  it("writes the notice to stderr and never to stdout", async () => {
    await fs.mkdir(path.join(home, ".vibeflow"), { recursive: true });
    await fs.writeFile(path.join(home, ".vibeflow", "token"), "legacy-token", {
      mode: 0o600,
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    // A pointer-less project: local mode, and the retired global file is noticed.
    const auth = await resolveProjectAuth(projectDir);

    expect(auth.mode).toBe("local");
    expect(error.mock.calls.flat().join("\n")).toContain(
      "Legacy global token is ignored",
    );
    expect(log).not.toHaveBeenCalled();
  });

  it("stays silent on both streams when no legacy file exists", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await resolveProjectAuth(projectDir);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
