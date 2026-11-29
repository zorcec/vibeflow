/**
 * `list_boards` (ticket hftrzxnp930w4be2m9wkwspc) — account-scoped board
 * discovery over `GET /api/v0/boards`.
 *
 * The three properties the tool exists for:
 *  - it returns EVERY board the credential can see (cursor-paged, projected
 *    to id/name/slug/role);
 *  - it sends NO `X-Vibeflow-Scope` header — this is the one v0 read that
 *    must stay unscoped, because it is the call a client makes before it has
 *    a boardId to scope to (a scoped answer would 422 the multi-board
 *    accounts it exists to serve);
 *  - a project with no credential refuses (fail-closed, ADR-0005) with the
 *    login fix as its suggestion, never a global credential.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { listBoards } from "../../src/core/operations/boards.js";
import type { OperationContext } from "../../src/core/operations.js";
import { writeProjectPointer } from "../../src/auth/project-pointer.js";
import { writeCredential } from "../../src/auth/credentials.js";

const API_URL = "https://api.test";

let projectDir: string;
let ctx: OperationContext;
const originals: Record<string, string | undefined> = {};

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vibeflow-list-boards-"));
  ctx = { projectDir, mode: "saas" };
  originals.VIBEFLOW_API_URL = process.env.VIBEFLOW_API_URL;
  process.env.VIBEFLOW_API_URL = API_URL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originals.VIBEFLOW_API_URL === undefined) {
    delete process.env.VIBEFLOW_API_URL;
  } else {
    process.env.VIBEFLOW_API_URL = originals.VIBEFLOW_API_URL;
  }
  rmSync(projectDir, { recursive: true, force: true });
});

interface CapturedRequest {
  url: string;
  headers: Record<string, string>;
}

/** Link the project to a board + credential, as `auth login` would. */
async function linkProject(boardId: string): Promise<void> {
  writeProjectPointer(projectDir, { apiUrl: API_URL, id: boardId });
  await writeCredential(API_URL, { token: "test-token", workspaceId: boardId });
}

/** Stub fetch with a queued sequence of JSON responses; captures requests. */
function stubFetch(
  responses: Array<{ status?: number; body: unknown }>,
): CapturedRequest[] {
  const seen: CapturedRequest[] = [];
  let call = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
        headers[k.toLowerCase()] = v;
      }
      seen.push({ url: String(input), headers });
      const spec = responses[Math.min(call, responses.length - 1)]!;
      call += 1;
      if ((spec.status ?? 200) >= 400) {
        return new Response(JSON.stringify(spec.body), {
          status: spec.status ?? 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(spec.body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  return seen;
}

describe("list_boards operation", () => {
  it("returns every board the credential can see, following the cursor", async () => {
    await linkProject("board-first");
    const seen = stubFetch([
      {
        body: {
          items: [{ id: "board-first", name: "Acme", slug: "acme", role: "owner" }],
          nextCursor: "page-2",
        },
      },
      {
        body: {
          items: [
            { id: "board-second", name: "Second", slug: "second", role: "member" },
          ],
          nextCursor: null,
        },
      },
    ]);

    const result = await listBoards(ctx, {});

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.boards).toEqual([
      { id: "board-first", name: "Acme", slug: "acme", role: "owner" },
      { id: "board-second", name: "Second", slug: "second", role: "member" },
    ]);
    // Two pages, both against the account-scoped endpoint.
    expect(seen).toHaveLength(2);
    expect(seen[0]!.url).toBe(`${API_URL}/api/v0/boards`);
    expect(seen[1]!.url).toBe(`${API_URL}/api/v0/boards?cursor=page-2`);
  });

  it("sends Authorization ONLY — never a board scope header", async () => {
    await linkProject("board-scoped");
    const seen = stubFetch([{ body: { items: [], nextCursor: null } }]);

    const result = await listBoards(ctx, {});

    expect(result.ok).toBe(true);
    const headers = seen[0]!.headers;
    expect(headers.authorization).toBe("Bearer test-token");
    // The endpoint is account-scoped by design: a scope header here would
    // 422 exactly the multi-board accounts this tool exists to serve.
    expect(Object.keys(headers)).not.toContain("x-vibeflow-scope");
  });

  it("refuses without a credential instead of guessing a board", async () => {
    // No pointer, no credential: a plain local project.
    const seen = stubFetch([{ body: { items: [], nextCursor: null } }]);

    const result = await listBoards(ctx, {});

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("E_NOT_AUTHENTICATED");
    expect(result.error.suggestion).toContain("vibeflow auth login");
    expect(seen).toHaveLength(0);
  });
});
