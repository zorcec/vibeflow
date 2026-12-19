/**
 * Online mode signal in task output (ticket la1kmhzlfbo368aor1497vnb).
 *
 * Drives the REAL `tasks` command in-process (same harness shape as
 * saas-get-relations.test.ts) so the assertions prove the full path for both
 * backends:
 * - online: `--add`, `--edit`, `--get` and the listing footer carry the shared
 *   `mode: "online"` / `board: {id, apiUrl}` / `localFile: false` fields in
 *   JSON and the one-line `[online · board … · no local file]` tag in text;
 * - local: every shape stays byte-identical — no mode/board/localFile fields
 *   and no online tag.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import os, { tmpdir } from "node:os";
import type { Command } from "commander";
import { writeProjectPointer } from "../../../src/auth/project-pointer.js";
import { writeCredential } from "../../../src/auth/credentials.js";
import { getApiUrl } from "../../../src/core/api-url.js";

let createProgram: () => Command;
const cleanups: Array<() => void> = [];

const BOARD_ID = "o9qu6m9yr2e6ubpriyhxbfak";

beforeAll(async () => {
  process.env.VIBEFLOW_TELEMETRY = "0";
  process.env.VIBEFLOW_CLI_SKIP_PARSE = "1";
  process.env.VIBEFLOW_CLI_SKIP_REFRESH = "1";
  try {
    ({ createProgram } = await import("../../../src/index.js"));
  } finally {
    delete process.env.VIBEFLOW_CLI_SKIP_PARSE;
    delete process.env.VIBEFLOW_CLI_SKIP_REFRESH;
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const fn of cleanups.splice(0)) fn();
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

const stripAnsi = (s: string): string =>
  s.replace(/\u001b\[[0-9;]*m/g, "");

function fixture(prefix: string, online: boolean): {
  store: string;
  home: string;
} {
  const base = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  const store = join(base, "store");
  const home = join(base, "home");
  mkdirSync(store, { recursive: true });
  mkdirSync(home, { recursive: true });
  if (online) {
    writeProjectPointer(store, { apiUrl: getApiUrl(), id: BOARD_ID });
  }
  return { store, home };
}

function fakeResponse(payload: unknown): unknown {
  const body = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/json" },
    json: async () => payload,
    text: async () => body,
  };
}

function baseTask(id: string, title: string): Record<string, unknown> {
  return {
    id,
    title,
    description: "",
    status: "todo",
    boardId: BOARD_ID,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    links: [],
    comments: [],
    files: [],
  };
}

/** One mutable fake online board: GET detail/list, POST create, PATCH edit. */
function stubOnlineBoard(initial: Record<string, unknown>) {
  const state = { ...initial };
  const fetchMock = vi.fn(async (url: unknown, init?: unknown) => {
    const method = (
      (init as { method?: string } | undefined)?.method ?? "GET"
    ).toUpperCase();
    const pathname = new URL(String(url)).pathname;
    if (method === "POST") {
      state.id = "online-created-1";
      state.title = "Online made";
      return fakeResponse(state);
    }
    if (method === "PATCH") {
      const parsed = JSON.parse(
        String((init as { body?: string } | undefined)?.body ?? "{}"),
      ) as Record<string, unknown>;
      Object.assign(state, parsed);
      return fakeResponse(state);
    }
    if (pathname === "/api/v0/tasks") {
      return fakeResponse({ items: [state], nextCursor: null });
    }
    return fakeResponse(state);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function runCli(
  args: string[],
  opts: { online: boolean; home: string },
): Promise<Captured> {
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
  process.env.HOME = opts.home;
  const homeSpy = vi.spyOn(os, "homedir").mockReturnValue(opts.home);
  const store = args[0] as string;
  if (opts.online) {
    await writeCredential(getApiUrl(), { token: "test-token", workspaceId: BOARD_ID });
  }
  try {
    const program = createProgram();
    await program.parseAsync(["tasks", ...args], { from: "user" });
    await settle(() => stdout.length + stderr.length + logged.length);
    return { stdout, stderr, exitCode: process.exitCode, logged };
  } finally {
    logSpy.mockRestore();
    homeSpy.mockRestore();
    (process.stdout.write as unknown) = previous.stdout;
    (process.stderr.write as unknown) = previous.stderr;
    process.exitCode = previous.exitCode;
    if (previous.home === undefined) delete process.env.HOME;
    else process.env.HOME = previous.home;
  }
}

describe("online mode signal — --add", () => {
  it("text success line carries the online tag", async () => {
    const { store, home } = fixture("signal-online-add-text-", true);
    stubOnlineBoard(baseTask("online-created-1", "placeholder"));

    const r = await runCli(
      [store, "--add", "--title", "Online made"],
      { online: true, home },
    );
    const text = stripAnsi(r.logged.join("\n"));

    expect(text).toContain(
      "✓ Task created: Online made  [online · board o9qu6m9… · no local file]",
    );
    expect(text).toContain("id: online-created-1 | status: todo");
  });

  it("--json envelope carries mode, board and localFile", async () => {
    const { store, home } = fixture("signal-online-add-json-", true);
    stubOnlineBoard(baseTask("online-created-1", "placeholder"));

    const r = await runCli(
      [store, "--add", "--title", "Online made", "--json"],
      { online: true, home },
    );
    const envelope = JSON.parse(r.stdout) as Record<string, unknown>;

    expect(envelope.ok).toBe(true);
    expect(envelope.mode).toBe("online");
    expect(envelope.board).toEqual({ id: BOARD_ID, apiUrl: getApiUrl() });
    expect(envelope.localFile).toBe(false);
    expect((envelope.task as { id: string }).id).toBe("online-created-1");
  });
});

describe("online mode signal — --edit, --get, listing", () => {
  it("--edit text and JSON name the online board", async () => {
    const { store, home } = fixture("signal-online-edit-", true);
    stubOnlineBoard(baseTask("online-task-1", "Before"));

    const human = await runCli(
      [store, "--edit", "online-task-1", "--title", "After"],
      { online: true, home },
    );
    expect(stripAnsi(human.logged.join("\n"))).toContain(
      "✓ Task updated: After  [online · board o9qu6m9… · no local file]",
    );

    const json = await runCli(
      [store, "--edit", "online-task-1", "--title", "After", "--json"],
      { online: true, home },
    );
    const envelope = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(envelope.mode).toBe("online");
    expect(envelope.board).toEqual({ id: BOARD_ID, apiUrl: getApiUrl() });
    expect(envelope.localFile).toBe(false);
  });

  it("--get prints the online tag and carries the JSON fields", async () => {
    const { store, home } = fixture("signal-online-get-", true);
    stubOnlineBoard(baseTask("online-task-1", "Inspect me"));

    const human = await runCli(
      [store, "--get", "online-task-1"],
      { online: true, home },
    );
    const text = stripAnsi(human.logged.join("\n"));
    expect(text).toContain(
      "[online · board o9qu6m9… · no local file]",
    );

    const json = await runCli(
      [store, "--get", "online-task-1", "--json"],
      { online: true, home },
    );
    const envelope = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(envelope.mode).toBe("online");
    expect(envelope.board).toEqual({ id: BOARD_ID, apiUrl: getApiUrl() });
    expect(envelope.localFile).toBe(false);
  });

  it("listing footer prints the one-line online banner and JSON carries the fields", async () => {
    const { store, home } = fixture("signal-online-list-", true);
    stubOnlineBoard(baseTask("online-task-1", "Listed"));

    const human = await runCli([store], { online: true, home });
    const footer = stripAnsi(human.logged.join("\n"))
      .split("\n")
      .filter((l) => l.includes("online · board"));
    expect(footer).toHaveLength(1);
    expect(footer[0]).toContain(
      "[online · board o9qu6m9… · no local file]",
    );

    const json = await runCli([store, "--json"], { online: true, home });
    const envelope = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(envelope.mode).toBe("online");
    expect(envelope.board).toEqual({ id: BOARD_ID, apiUrl: getApiUrl() });
    expect(envelope.localFile).toBe(false);
  });
});

describe("local mode output stays byte-identical", () => {
  it("--add success line and --json envelope carry NO online fields", async () => {
    const { store, home } = fixture("signal-local-add-", false);

    const human = await runCli(
      [store, "--add", "--title", "Local title"],
      { online: false, home },
    );
    const lines = stripAnsi(human.logged.join("\n")).split("\n");
    expect(lines[0]).toBe("✓ Task created: Local title");
    expect(lines.join("\n")).not.toContain("online");
    expect(lines.join("\n")).not.toContain("no local file");

    const json = await runCli(
      [store, "--add", "--title", "Local second", "--json"],
      { online: false, home },
    );
    const envelope = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(envelope).not.toHaveProperty("mode");
    expect(envelope).not.toHaveProperty("board");
    expect(envelope).not.toHaveProperty("localFile");
    expect(Object.keys(envelope).sort()).toEqual(
      ["next_actions", "ok", "task"].sort(),
    );
  });

  it("--edit, --get and listing emit no online tag or fields", async () => {
    const { store, home } = fixture("signal-local-reads-", false);
    const added = await runCli(
      [store, "--add", "--title", "Local task", "--json"],
      { online: false, home },
    );
    const id = (JSON.parse(added.stdout) as { task: { id: string } }).task.id;

    const edited = await runCli(
      [store, "--edit", id, "--title", "Local renamed"],
      { online: false, home },
    );
    const editLines = stripAnsi(edited.logged.join("\n"));
    expect(editLines.split("\n")[0]).toBe("✓ Task updated: Local renamed");
    expect(editLines).not.toContain("online");

    const got = await runCli([store, "--get", id], { online: false, home });
    expect(stripAnsi(got.logged.join("\n"))).not.toContain("online");

    const listed = await runCli([store], { online: false, home });
    expect(stripAnsi(listed.logged.join("\n"))).not.toContain("online");

    for (const json of [
      await runCli([store, "--edit", id, "--title", "Local again", "--json"], {
        online: false,
        home,
      }),
      await runCli([store, "--get", id, "--json"], { online: false, home }),
      await runCli([store, "--json"], { online: false, home }),
    ]) {
      const envelope = JSON.parse(json.stdout) as Record<string, unknown>;
      expect(envelope).not.toHaveProperty("mode");
      expect(envelope).not.toHaveProperty("board");
      expect(envelope).not.toHaveProperty("localFile");
    }
  });
});
