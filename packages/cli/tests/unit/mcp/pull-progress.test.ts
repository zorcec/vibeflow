/**
 * MCP progress notifications on the `pull` tool (ticket znk1bgzuuidb4156mrc3gzi0).
 *
 * pi's MCP client sends `_meta.progressToken` and RESETS its per-request
 * timeout on every `notifications/progress` message — that reset is what
 * keeps a long batched export inside the 60 s default. These tests drive
 * `invokeManifestTool` (the one dispatch every MCP transport shares) with a
 * fake `extra` and assert:
 *  - a client that asked for progress gets notifications (monotonic
 *    `progress`, the token echoed, human messages) across a multi-batch
 *    pull — batch boundaries included, which are force-sent past the
 *    throttle;
 *  - a client that did NOT ask (no token) gets none, and the pull is
 *    otherwise byte-identical;
 *  - an omitted `extra` (chat-MCP, hand-built callers) still works.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { writeTar } from "@vibeflow-tools/shared/tar";
import {
  hashTaskRecord,
  sha256Hex,
} from "@vibeflow-tools/shared/delta-hash";

vi.mock("../../../src/auth/project-auth.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../src/auth/project-auth.js")>();
  return { ...actual, resolveProjectAuth: vi.fn() };
});
vi.mock("../../../src/auth/project-pointer.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../src/auth/project-pointer.js")>();
  return { ...actual, readProjectPointer: vi.fn() };
});
vi.mock("../../../src/auth/login.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/auth/login.js")>();
  return { ...actual, login: vi.fn(), maybeRefreshSettings: vi.fn() };
});

import { resolveProjectAuth } from "../../../src/auth/project-auth.js";
import { readProjectPointer } from "../../../src/auth/project-pointer.js";
import { saasAuth, TEST_API_URL } from "../helpers/mock-project-auth.js";
import { invokeManifestTool } from "../../../src/mcp/server.js";
import { manifest } from "../../../src/mcp/manifest.js";
import type { OperationContext } from "../../../src/core/operations.js";

const pullTool = manifest.find((t) => t.name === "pull")!;
const BOARD = {
  id: "b_1",
  name: "My Board",
  url: "http://x",
  icon: null,
  email: null,
};

type ProgressExtra = NonNullable<Parameters<typeof invokeManifestTool>[4]>;

function taskRecord(id: string): Record<string, unknown> {
  return {
    id,
    title: `Task ${id}`,
    description: "desc",
    status: "todo",
    selector: "/",
    created: "2026-01-01T00:00:00.000Z",
    comments: [],
    files: [],
  };
}

/** A two-batch board server (cap 1 task per response) with batch headers. */
function stubTwoBatchFetch() {
  const ids = ["t01", "t02"];
  const archiveFor = (id: string): Buffer =>
    gzipSync(
      writeTar([
        {
          path: "manifest.json",
          data: Buffer.from(
            JSON.stringify({
              version: 1,
              taskCount: 1,
              fileCount: 0,
              totalFileBytes: 0,
              tasks: [{ cliId: id, hash: hashTaskRecord(taskRecord(id)) }],
              files: [],
            }),
          ),
        },
        {
          path: `tasks/${id}.json`,
          data: Buffer.from(JSON.stringify({ clientId: id, record: taskRecord(id) })),
        },
      ]),
    );
  return vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    const after = url.searchParams.get("after");
    const idx = after ? ids.indexOf(after) + 1 : 0;
    const id = ids[idx]!;
    const more = idx < ids.length - 1;
    return new Response(archiveFor(id) as unknown as BodyInit, {
      status: 200,
      headers: {
        "content-type": "application/gzip",
        "x-vibeflow-export-complete": String(!more),
        ...(more ? { "x-vibeflow-export-next-cursor": id } : {}),
      },
    });
  }) as unknown as typeof fetch;
}

function payloadOf(
  res: Awaited<ReturnType<typeof invokeManifestTool>>,
): Record<string, unknown> {
  return JSON.parse((res.content[0] as { text: string }).text) as Record<
    string,
    unknown
  >;
}

function makeExtra(progressToken?: string): {
  extra: ProgressExtra;
  sendNotification: ReturnType<typeof vi.fn>;
} {
  const sendNotification = vi.fn(async () => {});
  const extra = {
    ...(progressToken !== undefined ? { _meta: { progressToken } } : {}),
    sendNotification,
    sendRequest: vi.fn(),
    signal: new AbortController().signal,
    requestId: 1,
  } as unknown as ProgressExtra;
  return { extra, sendNotification };
}

beforeEach(() => {
  vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
  vi.mocked(readProjectPointer).mockReturnValue({
    apiUrl: TEST_API_URL,
    id: BOARD.id,
  });
  vi.stubGlobal("fetch", stubTwoBatchFetch());
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("MCP pull progress notifications", () => {
  it("sends notifications/progress across a multi-batch pull when the client sent a token", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "mcp-pull-progress-"));
    const { extra, sendNotification } = makeExtra("pt-1");
    const ctx: OperationContext = { projectDir, mode: "saas" };

    const res = await invokeManifestTool(pullTool, ctx, {}, undefined, extra);
    const payload = payloadOf(res);
    expect(payload.added).toBe(2); // both batches applied

    expect(sendNotification.mock.calls.length).toBeGreaterThanOrEqual(2);
    const notifications = sendNotification.mock.calls.map(
      (c) => c[0] as { method: string; params: Record<string, unknown> },
    );
    for (const n of notifications) {
      expect(n.method).toBe("notifications/progress");
      expect(n.params.progressToken).toBe("pt-1");
      expect(typeof n.params.message).toBe("string");
      expect(String(n.params.message).length).toBeGreaterThan(0);
    }
    const progresses = notifications.map((n) => n.params.progress as number);
    expect(progresses).toEqual([...progresses].sort((a, b) => a - b));
    expect(new Set(progresses).size).toBe(progresses.length); // strictly rising
    // The messages narrate the pull (batch boundaries are force-sent).
    const messages = notifications.map((n) => String(n.params.message));
    expect(messages.some((m) => m.includes("Pull: fetching"))).toBe(true);
    expect(messages.some((m) => m.includes("next window"))).toBe(true);
    // The shared context never keeps the sender (per-call copy only).
    expect(ctx.onProgress).toBeUndefined();
  });

  it("a client with NO progress token gets no notifications and the same result", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "mcp-pull-progress-"));
    const { extra, sendNotification } = makeExtra(undefined);
    const ctx: OperationContext = { projectDir, mode: "saas" };

    const res = await invokeManifestTool(pullTool, ctx, {}, undefined, extra);

    expect(payloadOf(res).added).toBe(2);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("an omitted extra (chat-MCP / hand-built callers) keeps working", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "mcp-pull-progress-"));
    const ctx: OperationContext = { projectDir, mode: "saas" };

    const res = await invokeManifestTool(pullTool, ctx, {});

    expect(payloadOf(res).added).toBe(2);
  });
});
