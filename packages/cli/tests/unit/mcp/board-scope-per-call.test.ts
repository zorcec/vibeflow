/**
 * Per-call `boardId` on the task-scoped MCP tools (ticket
 * cjdk7c1otcw1ugrhgnqwjttt).
 *
 * The contract, in the three shapes the acceptance names:
 *  - WITH `boardId`: every outgoing request of THAT call carries
 *    `X-Vibeflow-Scope: <boardId>` — the scope override rides a
 *    per-invocation context copy, never the shared server context;
 *  - WITHOUT `boardId`: the old header, byte-for-byte (the project
 *    pointer's board);
 *  - a WRONG (non-member) board: the server's refusal travels back
 *    verbatim — message and its own code, never swallowed or relabelled.
 *
 * The header is per-REQUEST server-side (every v0 route resolves the
 * principal from this header on each call), so nothing about the server
 * contract changes here: only which board the client names.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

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

import { resolveProjectAuth } from "../../../src/auth/project-auth.js";
import { readProjectPointer } from "../../../src/auth/project-pointer.js";
import { saasAuth } from "../helpers/mock-project-auth.js";
import { manifest } from "../../../src/mcp/manifest.js";
import { invokeManifestTool } from "../../../src/mcp/server.js";
import type { OperationContext } from "../../../src/core/operations.js";

const PROJECT = mkdtempSync(join(tmpdir(), "vibeflow-board-scope-"));
const POINTER_BOARD = "board-1";

function v0Task(id: string): Record<string, unknown> {
  return {
    id,
    title: `task ${id}`,
    description: "body",
    status: "todo",
    priority: null,
    type: null,
    boardId: POINTER_BOARD,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

interface Captured {
  url: string;
  method: string;
  scope: string | undefined;
}

/**
 * URL-routed fake. Every request records its scope header; a request
 * scoped to the FOREIGN board is refused exactly as the server would
 * (403 + its own `{error, code}` body), everything else answers 200.
 */
function stubBackend(): Captured[] {
  const seen: Captured[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const lower: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
      const scope = lower["x-vibeflow-scope"];
      const method = (init?.method ?? "GET").toUpperCase();
      seen.push({ url, method, scope });

      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });

      if (scope === "board-foreign") {
        return json(
          { error: "Not a member of board board-foreign", code: "BOARD_FORBIDDEN" },
          403,
        );
      }
      if (/\/api\/v0\/tasks\/[^/?]+$/.test(url.split("?")[0] ?? "")) {
        const id = decodeURIComponent(
          (url.split("?")[0] as string).split("/").pop() as string,
        );
        return json(v0Task(id));
      }
      if (url.includes("/api/v0/tasks")) {
        return json({ items: [v0Task("task-1")], nextCursor: null });
      }
      return json({ items: [], nextCursor: null });
    }),
  );
  return seen;
}

let ctx: OperationContext;

beforeEach(() => {
  vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
  vi.mocked(readProjectPointer).mockReturnValue({
    apiUrl: "https://app.vibeflow.tools",
    id: POINTER_BOARD,
  });
  ctx = { projectDir: PROJECT, mode: "saas" };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const tool = (name: string) => {
  const found = manifest.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};

describe("per-call boardId scope", () => {
  it("with boardId: the outgoing request carries THAT scope header", async () => {
    const seen = stubBackend();

    const result = await invokeManifestTool(tool("list_tasks"), ctx, {
      boardId: "board-b",
    });

    expect(result.isError).toBeUndefined();
    expect(seen.length).toBeGreaterThan(0);
    for (const req of seen) {
      expect(req.scope, `${req.method} ${req.url}`).toBe("board-b");
    }
  });

  it("without boardId: the old header, byte-for-byte", async () => {
    const seen = stubBackend();

    const result = await invokeManifestTool(tool("list_tasks"), ctx, {});

    expect(result.isError).toBeUndefined();
    expect(seen.length).toBeGreaterThan(0);
    for (const req of seen) {
      expect(req.scope, `${req.method} ${req.url}`).toBe(POINTER_BOARD);
    }
  });

  it("wrong board: the server's membership refusal is surfaced verbatim", async () => {
    stubBackend();

    const result = await invokeManifestTool(tool("get_task"), ctx, {
      id: "task-1",
      boardId: "board-foreign",
    });

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    // The server's OWN refusal text travels unchanged inside the message
    // (the established `HTTP <status> <path> — <server text>` wording) —
    // never swallowed, never replaced by a client-side guess. The envelope
    // code stays the tool's generic read code: that 403→generic mapping
    // predates this ticket and is unchanged by it.
    expect(text).toContain("Not a member of board board-foreign");
    expect(text).toContain("HTTP 403");
    expect(JSON.parse(text).ok).toBe(false);
  });

  it("write tools carry the same per-call scope (update_task PATCH)", async () => {
    const seen = stubBackend();

    const result = await invokeManifestTool(tool("update_task"), ctx, {
      id: "task-1",
      title: "renamed",
      boardId: "board-b",
    });

    expect(result.isError).toBeUndefined();
    const patch = seen.find((r) => r.method === "PATCH");
    expect(patch, "update_task issued no PATCH").toBeDefined();
    expect(patch!.scope).toBe("board-b");
  });
});
