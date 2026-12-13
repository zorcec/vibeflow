/**
 * CLI e2e — stdout stays parseable ALONE when a retired legacy global token
 * (`~/.vibeflow/token`) is still on disk (ticket utmnjlcvwsv5ofyy51s6yu5b).
 *
 * The once-per-process "Legacy global token is ignored …" notice used to be
 * written with `console.log`, so on every machine in the migration population
 * a prose line prefixed the answer — including `--json` runs, which the README
 * promises are "empty or exactly one JSON document", and including the MCP
 * stdio transport, where stdout carries JSON-RPC frames only.
 *
 * These are real spawns of the built CLI: the assertion is on the byte stream a
 * machine consumer sees, not on an internal function's choice of stream.
 */
import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnCli } from "./mcp-helpers.js";

const cleanups: Array<() => void> = [];

function freshDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const NOTICE = "Legacy global token is ignored";

/** A HOME carrying the retired machine-global token file. */
function legacyHome(): string {
  const home = freshDir("legacy-token-home-");
  mkdirSync(join(home, ".vibeflow"), { recursive: true });
  writeFileSync(join(home, ".vibeflow", "token"), "legacy-global-token", {
    mode: 0o600,
  });
  return home;
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

describe("legacy global-token notice never touches stdout", () => {
  it("tasks --json stdout parses as JSON and the notice lands on stderr", async () => {
    const store = freshDir("legacy-token-store-");
    const home = legacyHome();
    const add = await spawnCli(
      ["tasks", store, "--add", "--title", "A task", "--json"],
      { cwd: store, home },
    );
    expect(add.code).toBe(0);

    const r = await spawnCli(["tasks", store, "--json"], { cwd: store, home });
    expect(r.code).toBe(0);

    // The machine contract: stdout is EMPTY or EXACTLY one JSON document.
    expect(r.stdout.trimStart().startsWith("{")).toBe(true);
    const doc = JSON.parse(r.stdout) as { ok: boolean; tasks: unknown[] };
    expect(doc.ok).toBe(true);
    expect(Array.isArray(doc.tasks)).toBe(true);

    // …and the notice is still delivered, on the diagnostic stream.
    expect(r.stderr).toContain(NOTICE);
  });

  it("tasks --get --json stdout parses too (the notice is per-process, not per-command)", async () => {
    const store = freshDir("legacy-token-get-store-");
    const home = legacyHome();
    const add = await spawnCli(
      ["tasks", store, "--add", "--title", "Gettable", "--json"],
      { cwd: store, home },
    );
    expect(add.code).toBe(0);
    const id = (JSON.parse(add.stdout) as { task: { id: string } }).task.id;

    const r = await spawnCli(["tasks", store, "--get", id, "--json"], {
      cwd: store,
      home,
    });
    expect(r.code).toBe(0);
    expect(r.stdout.trimStart().startsWith("{")).toBe(true);
    expect((JSON.parse(r.stdout) as { ok: boolean }).ok).toBe(true);
    expect(r.stderr).toContain(NOTICE);
  });

  it("human mode also routes the notice to stderr — stdout carries the answer only", async () => {
    const store = freshDir("legacy-token-human-store-");
    const home = legacyHome();
    const add = await spawnCli(["tasks", store, "--add", "--title", "Human"], {
      cwd: store,
      home,
    });
    expect(add.code).toBe(0);
    expect(add.stdout).not.toContain(NOTICE);
    expect(add.stderr).toContain(NOTICE);

    const list = await spawnCli(["tasks", store], { cwd: store, home });
    expect(list.code).toBe(0);
    expect(list.stdout).not.toContain(NOTICE);
    expect(list.stderr).toContain(NOTICE);
  });
});
