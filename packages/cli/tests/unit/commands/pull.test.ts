/**
 * `vibeflow pull` command surface (commands/pull.ts).
 *
 * Pins the contract the task states: the write target (`--out` vs the
 * positional dir), `--dry-run` writing nothing, the refusal mapping
 * (403 EXPORT_NOT_ALLOWED → plan message, exit non-zero, exactly one
 * attempt), and the honest summary shape.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { writeTar } from "@vibeflow-tools/shared/tar";
import {
  hashTaskRecord,
  sha256Hex,
} from "@vibeflow-tools/shared/delta-hash";
import { PULL_BATCH_LIMIT, PULL_BATCH_MAX_BYTES } from "../../../src/saas/pull.js";

vi.mock("../../../src/auth/project-auth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/auth/project-auth.js")>();
  return { ...actual, resolveProjectAuth: vi.fn() };
});
vi.mock("../../../src/auth/project-pointer.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/auth/project-pointer.js")>();
  return { ...actual, readProjectPointer: vi.fn() };
});
// Keep the real pull flow; only the interactive login is stubbed out.
vi.mock("../../../src/auth/login.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../src/auth/login.js")>();
  return { ...actual, login: vi.fn(), maybeRefreshSettings: vi.fn() };
});

import { resolveProjectAuth } from "../../../src/auth/project-auth.js";
import { readProjectPointer } from "../../../src/auth/project-pointer.js";
import { saasAuth, localAuth, TEST_API_URL } from "../helpers/mock-project-auth.js";
import * as loginModule from "../../../src/auth/login.js";
import {
  pull,
  resolvePullTarget,
  formatPullSummary,
  type PullResult,
} from "../../../src/commands/pull.js";

const BOARD = { id: "b_1", name: "My Board", url: "http://x", icon: null, email: null };

function taskRecord(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title: `Task ${id}`,
    description: "desc",
    status: "todo",
    selector: "/",
    created: "2026-01-01T00:00:00.000Z",
    comments: [],
    files: [],
    ...extra,
  };
}

/** Minimal valid export archive for one task (+ optional file). */
function makeArchive(
  tasks: Array<{ clientId: string; record: Record<string, unknown> }>,
  files: Array<{ clientId: string; name: string; data: Buffer }> = [],
): Buffer {
  return gzipSync(
    writeTar([
      {
        path: "manifest.json",
        data: Buffer.from(
          JSON.stringify({
            version: 1,
            taskCount: tasks.length,
            fileCount: files.length,
            totalFileBytes: files.reduce((s, f) => s + f.data.length, 0),
            tasks: tasks.map((t) => ({ cliId: t.clientId, hash: hashTaskRecord(t.record) })),
            files: files.map((f) => ({
              cliId: f.clientId,
              name: f.name,
              size: f.data.length,
              sha256: sha256Hex(f.data),
            })),
          }),
        ),
      },
      ...tasks.map((t) => ({
        path: `tasks/${t.clientId}.json`,
        data: Buffer.from(JSON.stringify({ clientId: t.clientId, record: t.record })),
      })),
      ...files.map((f) => ({ path: `files/${f.clientId}/${f.name}`, data: f.data })),
    ]),
  );
}

function stubArchiveFetch(bytes: Buffer) {
  return vi.fn(async () =>
    new Response(bytes as unknown as BodyInit, {
      status: 200,
      headers: { "content-type": "application/gzip" },
    }),
  );
}

function stubRefusal(status: number, code: string) {
  return vi.fn(async () => new Response(JSON.stringify({ error: "refused", code }), { status }));
}

function silence() {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
}

beforeEach(() => {
  vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
  vi.mocked(readProjectPointer).mockReturnValue({ apiUrl: TEST_API_URL, id: BOARD.id });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  process.exitCode = undefined;
});

describe("resolvePullTarget", () => {
  it("defaults to the positional dir", () => {
    expect(resolvePullTarget(".")).toBe(resolve("."));
    expect(resolvePullTarget("some/dir")).toBe(resolve("some/dir"));
  });

  it("--out wins over the positional dir", () => {
    expect(resolvePullTarget("some/dir", "other/place")).toBe(resolve("other/place"));
  });

  it("a blank --out falls back to the positional dir", () => {
    expect(resolvePullTarget("some/dir", "   ")).toBe(resolve("some/dir"));
  });
});

describe("formatPullSummary", () => {
  it("names every tally in one line", () => {
    expect(
      formatPullSummary({
        added: 2,
        merged: 1,
        unchanged: 5,
        conflicts: 1,
        filesWritten: 3,
        filesIdentical: 4,
        filesKept: 1,
        statusAdopted: 0,
        filesSkipped: 2,
        missingBytes: 2,
      }),
    ).toBe(
      "2 added, 1 merged, 5 unchanged, 1 conflict(s) kept local; files: 3 file(s) written, 4 identical, 1 kept, 2 skipped, 2 linked (no bytes)",
    );
  });

  it("names which side won when status followed the remote record", () => {
    expect(
      formatPullSummary({
        added: 0,
        merged: 39,
        unchanged: 1797,
        conflicts: 42,
        filesWritten: 0,
        filesIdentical: 781,
        filesKept: 0,
        statusAdopted: 39,
        filesSkipped: 0,
        missingBytes: 0,
      }),
    ).toBe(
      "0 added, 39 merged, 1797 unchanged, 42 conflict(s) (39 status followed remote, remainder kept local); files: 0 file(s) written, 781 identical, 0 kept, 0 skipped",
    );
  });
});

describe("pull — dry run", () => {
  it("fetches and verifies but writes nothing", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const bytes = makeArchive([{ clientId: "t1", record: taskRecord("t1") }]);
    vi.stubGlobal("fetch", stubArchiveFetch(bytes));
    silence();

    const result = (await pull(projectDir, {
      board: "b_1",
      dryRun: true,
    })) as PullResult;

    expect(result.dryRun).toBe(true);
    expect(result.added).toBe(1);
    expect(existsSync(join(projectDir, ".vibeflow", "tasks"))).toBe(false);
    expect(process.exitCode).toBeUndefined();
  });

  it("--out redirects the write target", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const outDir = mkdtempSync(join(tmpdir(), "pull-out-"));
    const bytes = makeArchive([{ clientId: "t1", record: taskRecord("t1") }]);
    vi.stubGlobal("fetch", stubArchiveFetch(bytes));
    silence();

    const result = (await pull(projectDir, { board: "b_1", out: outDir })) as PullResult;

    expect(result.added).toBe(1);
    expect(existsSync(join(projectDir, ".vibeflow", "tasks"))).toBe(false);
    expect(existsSync(join(outDir, ".vibeflow", "tasks"))).toBe(true);
  });
});

describe("pull — live merge", () => {
  it("writes tasks and files, and reports them honestly", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const bytes = makeArchive(
      [{ clientId: "t1", record: taskRecord("t1", { sortKey: "0002" }) }],
      [{ clientId: "t1", name: "note.txt", data: Buffer.from("hello") }],
    );
    vi.stubGlobal("fetch", stubArchiveFetch(bytes));
    silence();

    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;

    expect(result.dryRun).toBe(false);
    expect(result.added).toBe(1);
    expect(result.filesWritten).toBe(1);
    expect(result.board).toBe(BOARD.id); // ADR-0005: the pointer carries the board id, not its display name
    expect(result.notices).toEqual([{ code: "PULL_COMPLETED", message: "Pull completed" }]);
    const stored = JSON.parse(
      readFileSync(
        join(projectDir, ".vibeflow", "tasks", "2026-01-01", "t1.json"),
        "utf-8",
      ),
    ) as { title: string };
    expect(stored.title).toBe("Task t1");
    expect(
      readFileSync(join(projectDir, ".vibeflow", "tasks", "files", "t1", "note.txt"), "utf-8"),
    ).toBe("hello");
  });

  it("an existing task with extra local data merges additively and is reported", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const taskDir = join(projectDir, ".vibeflow", "tasks", "2026-01-01");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(
      join(taskDir, "t1.json"),
      JSON.stringify(taskRecord("t1", { baselineFile: "keep-me.png" })),
    );
    const bytes = makeArchive([
      { clientId: "t1", record: taskRecord("t1", { reportBack: true }) },
    ]);
    vi.stubGlobal("fetch", stubArchiveFetch(bytes));
    silence();

    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;

    expect(result.merged).toBe(1);
    expect(result.added).toBe(0);
    const stored = JSON.parse(readFileSync(join(taskDir, "t1.json"), "utf-8")) as Record<
      string,
      unknown
    >;
    expect(stored.baselineFile).toBe("keep-me.png");
    expect(stored.reportBack).toBe(true);
  });
});

describe("pull — refusals", () => {
  it("403 EXPORT_NOT_ALLOWED prints the plan message, exits non-zero, and never retries", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const fetchMock = stubRefusal(403, "EXPORT_NOT_ALLOWED");
    vi.stubGlobal("fetch", fetchMock);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});

    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(result.notices[0]?.code).toBe("E_PLAN_REQUIRED");
    expect(errSpy.mock.calls.flat().join("\n")).toContain("Pro plan");
  });

  it("413 EXPORT_TOO_LARGE is non-retryable", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const fetchMock = stubRefusal(413, "EXPORT_TOO_LARGE");
    vi.stubGlobal("fetch", fetchMock);
    silence();

    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(result.notices[0]?.code).toBe("E_EXPORT_TOO_LARGE");
  });

  it("a corrupt archive writes nothing and exits non-zero", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    vi.stubGlobal("fetch", stubArchiveFetch(Buffer.from("not-gzip")));
    silence();

    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;

    expect(process.exitCode).toBe(1);
    expect(result.notices[0]?.code).toBe("PULL_VERIFY_FAILED");
    expect(existsSync(join(projectDir, ".vibeflow", "tasks"))).toBe(false);
  });
});

describe("pull — auth", () => {
  it("starts the login flow when no token is stored, and refuses when it still fails", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(localAuth());
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    silence();
    const originalExitCode = process.exitCode;

    await pull(projectDir, { board: "b_1" });

    expect(loginModule.login).toHaveBeenCalledOnce();
    expect(process.exitCode).toBe(4);
    process.exitCode = originalExitCode;
  });

  it("a 401 maps to the auth exit code", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    vi.stubGlobal("fetch", stubRefusal(401, "UNAUTHORIZED"));
    silence();

    await pull(projectDir, { board: "b_1" });

    expect(process.exitCode).toBe(4);
  });
});

// ── Batched pull (ticket znk1bgzuuidb4156mrc3gzi0) ──
//
// The AC in one block: a board sized like today's (376 files / +24k lines)
// completes as ≥2 batched requests, each individually <40 s (the stub is a
// SLOW server — timings are instrumented per request, and the batch BOUNDS
// are what carry the claim, never wall-clock against the real edge);
// a mid-batch failure rolls back through the journal and a re-run
// completes; an old server's full archive is one batch; a second pull of
// the same board is a byte-no-op.

type StubFile = { name: string; data: Buffer };
type StubTask = { id: string; record: Record<string, unknown>; files: StubFile[] };

interface StubServerOptions {
  /** Answer like an OLD server: ignore every batch param, no batch headers. */
  oldServer?: boolean;
  /** Server-side cap below the client's limit (forces batching on small boards). */
  capTasks?: number;
  /** Fail the Nth request (1-based) with `failStatus` (default 500). */
  failAtRequest?: number;
  failStatus?: number;
  /** Artificial per-request latency — the "slow server". */
  latencyMs?: number;
}

interface RecordedRequest {
  url: string;
  taskCount: number;
  fileBytes: number;
  durationMs: number;
}

/**
 * A fetch double that SERVES a board the way the export route does: slices
 * by the request's `after`/`limit`/`maxBytes` (first task always ships,
 * then stop at the task limit or the byte budget), records per-request
 * bounds + timing, and answers with the batch headers. `oldServer` ignores
 * the params entirely and serves the full archive headerless.
 */
function makeBoardServer(tasks: StubTask[], opts: StubServerOptions = {}) {
  const requests: RecordedRequest[] = [];
  let requestNo = 0;
  const sorted = [...tasks].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const fetchImpl = vi.fn(async (input: unknown) => {
    requestNo++;
    const url = String(input);
    const started = Date.now();
    if (opts.latencyMs) {
      await new Promise((r) => setTimeout(r, opts.latencyMs));
    }
    const record = (taskCount: number, fileBytes: number): RecordedRequest => ({
      url,
      taskCount,
      fileBytes,
      durationMs: Date.now() - started,
    });
    if (opts.failAtRequest === requestNo) {
      requests.push(record(0, 0));
      return new Response(JSON.stringify({ error: "boom", code: "INTERNAL" }), {
        status: opts.failStatus ?? 500,
      });
    }
    const u = new URL(url);
    const after = u.searchParams.get("after");
    const limitRaw = u.searchParams.get("limit");
    const maxBytesRaw = u.searchParams.get("maxBytes");

    let startIdx = 0;
    if (after) {
      startIdx = sorted.findIndex((t) => t.id > after);
      if (startIdx < 0) startIdx = sorted.length;
    }
    const limit = opts.oldServer
      ? Number.POSITIVE_INFINITY
      : Math.min(
          limitRaw ? Number(limitRaw) : Number.POSITIVE_INFINITY,
          opts.capTasks ?? Number.POSITIVE_INFINITY,
        );
    const maxBytes =
      opts.oldServer || !maxBytesRaw
        ? Number.POSITIVE_INFINITY
        : Number(maxBytesRaw);

    const slice: StubTask[] = [];
    let bytes = 0;
    let cut = false;
    for (let i = startIdx; i < sorted.length; i++) {
      const task = sorted[i]!;
      const rowBytes = task.files.reduce((s, f) => s + f.data.length, 0);
      if (slice.length >= limit) {
        cut = true;
        break;
      }
      if (slice.length > 0 && bytes + rowBytes > maxBytes) {
        cut = true;
        break;
      }
      slice.push(task);
      bytes += rowBytes;
    }
    const lastIdx = startIdx + slice.length - 1;
    const more = !opts.oldServer && (cut || lastIdx < sorted.length - 1);

    const archive = makeArchive(
      slice.map((t) => ({ clientId: t.id, record: t.record })),
      slice.flatMap((t) => t.files.map((f) => ({ clientId: t.id, ...f }))),
    );
    requests.push(record(slice.length, bytes));
    return new Response(archive as unknown as BodyInit, {
      status: 200,
      headers: {
        "content-type": "application/gzip",
        ...(opts.oldServer
          ? {}
          : {
              "x-vibeflow-export-complete": String(!more),
              ...(more && slice.length > 0
                ? { "x-vibeflow-export-next-cursor": slice[slice.length - 1]!.id }
                : {}),
            }),
      },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

function stubBoardTask(id: string, files: StubFile[] = []): StubTask {
  return { id, record: taskRecord(id, { sortKey: `0000${id}` }), files };
}

/** Hashes of every task-file byte under `.vibeflow/tasks` (the pull's writes). */
function snapshotTaskStore(projectDir: string): Map<string, string> {
  const root = join(projectDir, ".vibeflow", "tasks");
  const out = new Map<string, string>();
  if (!existsSync(root)) return out;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) {
        out.set(abs.slice(root.length + 1), sha256Hex(readFileSync(abs)));
      }
    }
  };
  walk(root);
  return out;
}

function journalDirs(projectDir: string): string[] {
  const proto = join(projectDir, ".vibeflow");
  if (!existsSync(proto)) return [];
  return readdirSync(proto).filter((e) => e.startsWith(".pull-journal-"));
}

describe("pull — batched export", () => {
  it("an old server (no batch headers, params ignored) still answers the full archive in ONE request", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const board = [
      stubBoardTask("t01", [{ name: "a.txt", data: Buffer.from("one") }]),
      stubBoardTask("t02"),
      stubBoardTask("t03", [{ name: "b.txt", data: Buffer.from("two") }]),
    ];
    const { fetchImpl, requests } = makeBoardServer(board, { oldServer: true });
    vi.stubGlobal("fetch", fetchImpl);
    silence();

    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;

    // ONE request: the headerless full archive reads as a single batch —
    // the client must not loop on an old server.
    expect(requests).toHaveLength(1);
    // …and the batch window WAS offered (an old server simply ignores it).
    expect(requests[0]!.url).toContain(`limit=${PULL_BATCH_LIMIT}`);
    expect(requests[0]!.url).toContain(`maxBytes=${PULL_BATCH_MAX_BYTES}`);
    expect(result.added).toBe(3);
    expect(result.filesWritten).toBe(2);
    expect(process.exitCode).toBeUndefined();
  });

  it("a board sized like today's (376 files / ~24k lines) completes as ≥2 bounded batches, each <40 s", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    // Size maths (the decision comment's board): 376 files × 64 lines ×
    // ~40 B ≈ 940 KiB of file bytes > PULL_BATCH_MAX_BYTES (512 KiB), so
    // the byte budget alone forces ≥2 batches; PULL_BATCH_LIMIT (100 tasks)
    // is not hit first because the bytes cut earlier.
    const FILE_COUNT = 376;
    const FILE_BYTES = 64 * 40;
    const TASK_COUNT = 120;
    const board: StubTask[] = [];
    for (let i = 0; i < TASK_COUNT; i++) {
      board.push(stubBoardTask(`t${String(i).padStart(3, "0")}`));
    }
    for (let f = 0; f < FILE_COUNT; f++) {
      board[f % TASK_COUNT]!.files.push({
        name: `f${String(f).padStart(3, "0")}.ts`,
        data: Buffer.alloc(FILE_BYTES, "x"),
      });
    }
    const { fetchImpl, requests } = makeBoardServer(board, { latencyMs: 3 });
    vi.stubGlobal("fetch", fetchImpl);
    silence();

    const started = Date.now();
    const result = (await pull(projectDir, { board: "b_1" })) as PullResult;
    const totalMs = Date.now() - started;

    // ≥2 batched requests — the whole-board archive was NOT served at once.
    expect(requests.length).toBeGreaterThanOrEqual(2);
    for (const req of requests) {
      // The batch bounds every request must hold (what actually maps to
      // "<40 s against the edge": bounded tasks + bounded bytes), plus the
      // instrumented per-request timing the AC asks for.
      expect(req.taskCount).toBeLessThanOrEqual(PULL_BATCH_LIMIT);
      expect(req.fileBytes).toBeLessThanOrEqual(PULL_BATCH_MAX_BYTES);
      expect(req.durationMs).toBeLessThan(40_000);
    }
    // Every task and every file byte arrived exactly once across batches.
    expect(requests.reduce((s, r) => s + r.taskCount, 0)).toBe(TASK_COUNT);
    expect(requests.reduce((s, r) => s + r.fileBytes, 0)).toBe(FILE_COUNT * FILE_BYTES);
    expect(result.added).toBe(TASK_COUNT);
    expect(result.filesWritten).toBe(FILE_COUNT);
    // Sanity on the instrumented total: the stitched pull is seconds, not
    // the >60 s single-shot the batching exists to replace.
    expect(totalMs).toBeLessThan(40_000);
    expect(journalDirs(projectDir)).toEqual([]); // session finished cleanly
  });

  it("a failed continuation rolls EVERY applied batch back; the re-run completes", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    // A local task the pull must leave byte-identical (local-wins + additive).
    const localDir = join(projectDir, ".vibeflow", "tasks", "2026-01-01");
    mkdirSync(localDir, { recursive: true });
    const localRecord = taskRecord("local1", { localOnly: "keep-me", title: "local title" });
    writeFileSync(join(localDir, "local1.json"), JSON.stringify(localRecord));
    const before = snapshotTaskStore(projectDir);

    const board = Array.from({ length: 6 }, (_, i) =>
      stubBoardTask(`t0${i + 1}`, [{ name: "a.txt", data: Buffer.from(`bytes ${i}`) }]),
    );
    // capTasks=2 → three batches; batch 2's FETCH dies (500 = non-retryable).
    const failing = makeBoardServer(board, { capTasks: 2, failAtRequest: 2 });
    vi.stubGlobal("fetch", failing.fetchImpl);
    silence();

    const failed = (await pull(projectDir, { board: "b_1" })) as PullResult;

    // Batch 1 had already applied… and was rolled back: the store is
    // byte-identical to its pre-pull state, no journal left behind.
    expect(failed.added).toBe(0);
    expect(process.exitCode).toBe(1);
    expect([...snapshotTaskStore(projectDir).entries()]).toEqual([...before.entries()]);
    expect(existsSync(join(localDir, "t01.json"))).toBe(false);
    expect(existsSync(join(localDir, "t02.json"))).toBe(false);
    expect(journalDirs(projectDir)).toEqual([]);

    // Re-run against a healthy server: batches are idempotent, so the
    // completed batch1 is not re-applied destructively — the pull finishes.
    process.exitCode = undefined;
    const healthy = makeBoardServer(board, { capTasks: 2 });
    vi.stubGlobal("fetch", healthy.fetchImpl);
    const done = (await pull(projectDir, { board: "b_1" })) as PullResult;
    expect(done.added).toBe(6);
    expect(done.filesWritten).toBe(6);
    expect(process.exitCode).toBeUndefined();
    for (const t of board) {
      expect(existsSync(join(localDir, `${t.id}.json`))).toBe(true);
    }
    // The local task survived BOTH runs untouched (additive, local-wins).
    const localAfter = JSON.parse(readFileSync(join(localDir, "local1.json"), "utf-8")) as {
      localOnly?: string;
      title?: string;
    };
    expect(localAfter.localOnly).toBe("keep-me");
    expect(localAfter.title).toBe("local title");
    expect(journalDirs(projectDir)).toEqual([]);
  });

  it("pulling the same board twice is a byte-no-op the second time (idempotent batches)", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const board = [
      stubBoardTask("t01", [{ name: "a.txt", data: Buffer.from("one") }]),
      stubBoardTask("t02", [{ name: "b.txt", data: Buffer.from("two") }]),
      stubBoardTask("t03"),
      stubBoardTask("t04"),
    ];
    const first = makeBoardServer(board, { capTasks: 2 });
    vi.stubGlobal("fetch", first.fetchImpl);
    silence();

    const run1 = (await pull(projectDir, { board: "b_1" })) as PullResult;
    expect(first.requests).toHaveLength(2); // two batches of two
    expect(run1.added).toBe(4);
    expect(run1.filesWritten).toBe(2);
    const afterFirst = snapshotTaskStore(projectDir);

    const second = makeBoardServer(board, { capTasks: 2 });
    vi.stubGlobal("fetch", second.fetchImpl);
    const run2 = (await pull(projectDir, { board: "b_1" })) as PullResult;
    expect(second.requests.length).toBeGreaterThanOrEqual(2);
    // Unchanged tasks are not rewritten: same counts, same BYTES.
    expect(run2.added).toBe(0);
    expect(run2.merged).toBe(0);
    expect(run2.unchanged).toBe(4);
    expect(run2.filesWritten).toBe(0);
    expect(run2.filesIdentical).toBe(2);
    expect([...snapshotTaskStore(projectDir).entries()]).toEqual([...afterFirst.entries()]);
  });

  it("a multi-batch dry run verifies every window and writes nothing", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const board = Array.from({ length: 6 }, (_, i) => stubBoardTask(`t0${i + 1}`));
    const { fetchImpl, requests } = makeBoardServer(board, { capTasks: 2 });
    vi.stubGlobal("fetch", fetchImpl);
    silence();

    const result = (await pull(projectDir, { board: "b_1", dryRun: true })) as PullResult;

    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(result.dryRun).toBe(true);
    expect(result.added).toBe(6); // summed across the verified windows
    expect(existsSync(join(projectDir, ".vibeflow", "tasks"))).toBe(false);
    expect(journalDirs(projectDir)).toEqual([]);
  });

  it("progress fires at batch boundaries with force (the MCP timeout-reset seam)", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "pull-cmd-"));
    const board = Array.from({ length: 6 }, (_, i) => stubBoardTask(`t0${i + 1}`));
    const { fetchImpl } = makeBoardServer(board, { capTasks: 2 });
    vi.stubGlobal("fetch", fetchImpl);
    silence();

    const messages: Array<{ message: string; force: boolean }> = [];
    await pull(projectDir, {
      board: "b_1",
      onProgress: (message, opts) => {
        messages.push({ message, force: opts?.force === true });
      },
    });

    expect(messages.length).toBeGreaterThanOrEqual(3);
    // The first message lands BEFORE the first request (force)…
    expect(messages[0]!.force).toBe(true);
    expect(messages[0]!.message).toContain("fetching");
    // …streamed bytes ride in between…
    expect(messages.some((m) => m.message.includes("received"))).toBe(true);
    // …and every window boundary is FORCED (an unthrottled reset).
    expect(messages.some((m) => m.force && m.message.includes("next window"))).toBe(true);
  });
});
