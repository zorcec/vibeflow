/**
 * `fetchNotifications` — the ONE read behind `vibeflow notifications` and the
 * `get_notifications` tool (ticket ae96cee7, parent 4e4feca1).
 *
 * Local reads go through the store C1 writes (`.vibeflow/notifications.jsonl`),
 * so these tests seed a real temp project instead of stubbing the reader. The
 * online half injects its own transport and asserts the request it built: the
 * v0 path, the Bearer header and the board scope. The rule that matters on the
 * online path is FAIL CLOSED — a 401/500 is an error, never a silent local read.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Project auth is the ONE seam that decides "linked to a board": the online
// half of these tests needs a token, the local half must not have one.
vi.mock("../../src/auth/project-auth.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/auth/project-auth.js")>();
  return { ...actual, resolveProjectAuth: vi.fn() };
});

import { resolveProjectAuth } from "../../src/auth/project-auth.js";
import { saasAuth, localAuth } from "./helpers/mock-project-auth.js";
import {
  fetchNotifications,
  INVALID_SINCE_MESSAGE,
  NOTIFICATIONS_LOCAL_PATH,
  NOTIFICATIONS_V0_PATH,
  type FetchTransport,
} from "../../src/core/notifications-fetch.js";
import type { NotificationEvent } from "../../src/core/notifications.js";
import { addAgent, findAgentByName } from "../../src/core/agents/registry.js";

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(join(tmpdir(), "vf-notif-fetch-"));
  mkdirSync(join(projectDir, ".vibeflow"), { recursive: true });
  vi.mocked(resolveProjectAuth).mockResolvedValue(localAuth(projectDir));
  delete process.env.VIBEFLOW_API_URL;
});

afterEach(() => {
  vi.mocked(resolveProjectAuth).mockReset();
  vi.restoreAllMocks();
  rmSync(projectDir, { recursive: true, force: true });
  delete process.env.VIBEFLOW_API_URL;
});

/** Pin every volatile field so assertions can be exact. */
function event(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    id: "evt_aaaaaaaaaaaaaaaaaaaaaaaaaa",
    ts: "2026-11-22T10:00:00.000Z",
    type: "task.create",
    taskId: "task-1",
    actor: "agent",
    ...overrides,
  };
}

/** Write events exactly as the CLI does: one JSON line per event. */
function seedLog(events: NotificationEvent[]): void {
  writeFileSync(
    join(projectDir, ".vibeflow", "notifications.jsonl"),
    events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    "utf-8",
  );
}

/** A transport that records the request and answers a canned response. */
function stubTransport(response: unknown, status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl: FetchTransport = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => response,
    } as Response;
  };
  return { fetchImpl, calls };
}

describe("fetchNotifications — local backend", () => {
  it("reads the store the CLI writes, in file order, with the cursor", async () => {
    seedLog([
      event({ id: "evt_1", ts: "2026-11-22T10:00:00.000Z" }),
      event({
        id: "evt_2",
        ts: "2026-11-22T10:00:01.000Z",
        type: "task.update",
        changed: ["status"],
      }),
    ]);
    const result = await fetchNotifications(projectDir, { target: "local" });
    expect(result).toEqual({
      ok: true,
      target: "local",
      notifications: [
        {
          id: "evt_1",
          ts: "2026-11-22T10:00:00.000Z",
          type: "task.create",
          taskId: "task-1",
          actor: "agent",
        },
        {
          id: "evt_2",
          ts: "2026-11-22T10:00:01.000Z",
          type: "task.update",
          taskId: "task-1",
          actor: "agent",
          changed: ["status"],
        },
      ],
      nextTs: "2026-11-22T10:00:01.000Z",
      earliestTs: "2026-11-22T10:00:00.000Z",
      gap: false,
      truncated: false,
      count: 2,
      filteredCount: 0,
    });
  });

  it("passes `since` (inclusive) and `limit` (newest win) straight through", async () => {
    seedLog([
      event({ id: "evt_1", ts: "2026-11-22T10:00:00.000Z" }),
      event({ id: "evt_2", ts: "2026-11-22T10:00:01.000Z" }),
      event({ id: "evt_3", ts: "2026-11-22T10:00:02.000Z" }),
    ]);
    const limited = await fetchNotifications(projectDir, {
      target: "local",
      since: "2026-11-22T10:00:01.000Z",
      limit: 1,
    });
    expect(limited.ok).toBe(true);
    if (!limited.ok) return;
    // since is INCLUSIVE (the boundary event repeats), limit keeps the NEWEST.
    expect(limited.notifications.map((e) => (e as NotificationEvent).id)).toEqual([
      "evt_3",
    ]);
    expect(limited.truncated).toBe(true);
    expect(limited.nextTs).toBe("2026-11-22T10:00:02.000Z");
  });

  it("propagates `gap` when `since` predates what is still stored", async () => {
    seedLog([event({ id: "evt_1", ts: "2026-11-22T10:00:00.000Z" })]);
    const result = await fetchNotifications(projectDir, {
      target: "local",
      since: "2026-01-01T00:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.gap).toBe(true);
    expect(result.earliestTs).toBe("2026-11-22T10:00:00.000Z");
  });

  it("an absent log is an empty feed, not a failure", async () => {
    const result = await fetchNotifications(projectDir, { target: "local" });
    expect(result).toEqual({
      ok: true,
      target: "local",
      notifications: [],
      nextTs: null,
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 0,
      filteredCount: 0,
    });
  });

  it("resolves to local when the project has no board credential", async () => {
    // No explicit target: the project's own auth decides.
    const result = await fetchNotifications(projectDir, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target).toBe("local");
  });
});

describe("fetchNotifications — online backend", () => {
  beforeEach(() => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
  });

  it("calls GET {apiUrl}/api/v0/notifications with the PAT and the board scope", async () => {
    const { fetchImpl, calls } = stubTransport({
      notifications: [event()],
      nextTs: "2026-11-22T10:00:00.000Z",
      earliestTs: "2026-11-22T10:00:00.000Z",
      gap: false,
      truncated: false,
      count: 1,
    });
    const result = await fetchNotifications(projectDir, {
      target: "online",
      since: "2026-11-22T09:00:00.000Z",
      limit: 5,
      fetchImpl,
    });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe(NOTIFICATIONS_V0_PATH);
    expect(url.searchParams.get("since")).toBe("2026-11-22T09:00:00.000Z");
    expect(url.searchParams.get("limit")).toBe("5");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${saasAuth().token}`);
    // ADR-0005 board scoping: the same header every other v0 request carries.
    expect(headers["X-Vibeflow-Scope"]).toBe(saasAuth().workspaceId);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target).toBe("online");
    expect(result.count).toBe(1);
  });

  it("maps the board payload onto the one result shape", async () => {
    const { fetchImpl } = stubTransport({
      notifications: [],
      nextTs: "2026-11-22T11:00:00.000Z",
      earliestTs: null,
      gap: true,
      truncated: true,
      count: 0,
    });
    const result = await fetchNotifications(projectDir, {
      target: "online",
      fetchImpl,
    });
    expect(result).toEqual({
      ok: true,
      target: "online",
      notifications: [],
      nextTs: "2026-11-22T11:00:00.000Z",
      earliestTs: null,
      gap: true,
      truncated: true,
      count: 0,
      filteredCount: 0,
    });
  });

  it("401 and 500 are NOTIFICATIONS_FETCH_FAILED with the status", async () => {
    for (const status of [401, 500]) {
      const { fetchImpl } = stubTransport({}, status);
      const result = await fetchNotifications(projectDir, {
        target: "online",
        fetchImpl,
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.code).toBe("NOTIFICATIONS_FETCH_FAILED");
      expect(result.message).toContain(String(status));
    }
  });

  it("never falls back to the local feed when the board refuses", async () => {
    // A local log exists AND the board 500s: the caller asked for the board,
    // so the answer is the refusal — never these events.
    seedLog([event({ id: "evt_local" })]);
    const { fetchImpl } = stubTransport({}, 500);
    const result = await fetchNotifications(projectDir, {
      target: "online",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOTIFICATIONS_FETCH_FAILED");
  });

  it("a 200 without a notification list is a refusal, not an empty feed", async () => {
    const { fetchImpl } = stubTransport({ ok: true });
    const result = await fetchNotifications(projectDir, {
      target: "online",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOTIFICATIONS_FETCH_FAILED");
  });

  it("an explicit online read on an unlinked project fails closed", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(localAuth(projectDir));
    const result = await fetchNotifications(projectDir, { target: "online" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOT_AUTHENTICATED");
  });

  // ── The wake gate's key (ticket q2tguq76y7jxgp6vlluw8ovn) ────────────────
  // The hosted feed refuses a MUTED agent by name and delivers an ANONYMOUS
  // reader unchanged, so the follower must state its agent — and must state the
  // BOARD identity `$VIBEFLOW_ACTOR`, never the echo identity `pi-<pid>`, which
  // names no row. These three pins are the whole contract.
  it("sends X-Vibeflow-Agent with the BOARD identity, not the pi-session echo", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    process.env.VIBEFLOW_ACTOR = "Ada";
    try {
      const { fetchImpl, calls } = stubTransport({
        notifications: [],
        nextTs: null,
        earliestTs: null,
        gap: false,
        truncated: false,
        count: 0,
      });
      await fetchNotifications(projectDir, { target: "online", fetchImpl });
      const headers = calls[0]!.init.headers as Record<string, string>;
      expect(headers["X-Vibeflow-Agent"]).toBe("Ada");
      // The echo identity is a DIFFERENT thing (it suppresses this process's own
      // writes) and would be resolved here as `pi-<pid>` — never sent.
      expect(headers["X-Vibeflow-Agent"]).not.toMatch(/^pi-/);
    } finally {
      delete process.env.VIBEFLOW_ACTOR;
    }
  });

  it("sends NO agent header when the operator named no agent — an anonymous read stays anonymous", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    delete process.env.VIBEFLOW_ACTOR;
    const { fetchImpl, calls } = stubTransport({
      notifications: [],
      nextTs: null,
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 0,
    });
    await fetchNotifications(projectDir, { target: "online", fetchImpl });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers).not.toHaveProperty("X-Vibeflow-Agent");
  });

  it("409 NOTIFY_DISABLED is reported with the board's own sentence, never as an empty feed", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    process.env.VIBEFLOW_ACTOR = "Ada";
    const sentence =
      'Agent "Ada" is registered with notify=false: the row stays on the board, but the notification feed does not wake it. Turn the wake on with PATCH /api/v0/agents/ag_1 with { "notify": true } — it applies to the very next request, no re-registration.';
    const { fetchImpl } = stubTransport(
      { error: sentence, code: "NOTIFY_DISABLED" },
      409,
    );
    try {
      const result = await fetchNotifications(projectDir, {
        target: "online",
        fetchImpl,
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.code).toBe("NOTIFY_DISABLED");
      expect(result.status).toBe(409);
      // Verbatim: the sentence names the agent and the PATCH that ends the mute.
      expect(result.message).toBe(sentence);
      expect(result.message).toContain("notify=false");
      expect(result.message).toContain('"notify": true');
    } finally {
      delete process.env.VIBEFLOW_ACTOR;
    }
  });

  it("a board refusal with no readable body still names the status", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    const fetchImpl: FetchTransport = async () =>
      ({
        ok: false,
        status: 409,
        json: async () => {
          throw new Error("not json");
        },
      }) as unknown as Response;
    const result = await fetchNotifications(projectDir, {
      target: "online",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOTIFICATIONS_FETCH_FAILED");
    expect(result.message).toContain("409");
  });

  it("a NAMED server refusal keeps the status AND the board's words", async () => {
    // Not every error body is a wake refusal: a 401 must still read as a 401
    // (that is what an operator greps for), with the board's sentence after it.
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    const { fetchImpl } = stubTransport(
      { error: "unauthorized", code: "UNAUTHORIZED" },
      401,
    );
    const result = await fetchNotifications(projectDir, {
      target: "online",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("NOTIFICATIONS_FETCH_FAILED");
    expect(result.message).toContain("HTTP 401");
    expect(result.message).toContain("unauthorized");
  });
});

describe("fetchNotifications — the LOCAL twin of the wake gate", () => {
  // No header exists on a loopback board: the same rule is read from the
  // project's own `.vibeflow/agents.json`, with `$VIBEFLOW_ACTOR` as the
  // identity, so a muted agent's local follow prints the same refusal.
  function seedMuted(name: string, notify: boolean): { id: string } {
    addAgent(projectDir, { name, notify, role: "worker" });
    const row = findAgentByName(projectDir, name);
    if (row === null) throw new Error("seed failed");
    return { id: row.id };
  }

  it("refuses a muted agent by name, before reading anything", async () => {
    const { id } = seedMuted("Ada", false);
    seedLog([event({ id: "evt_muted" })]);
    process.env.VIBEFLOW_ACTOR = " ada "; // case/space must not create a new identity
    try {
      const result = await fetchNotifications(projectDir, { target: "local" });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.code).toBe("NOTIFY_DISABLED");
      expect(result.message).toContain('"Ada"');
      expect(result.message).toContain(`/api/v0/agents/${id}`);
      // Not an HTTP refusal — nothing was asked.
      expect(result.status).toBeUndefined();
    } finally {
      delete process.env.VIBEFLOW_ACTOR;
    }
  });

  it("reads normally once the wake is on, and for an agent with no row", async () => {
    seedMuted("Ada", true);
    seedLog([event({ id: "evt_awake" })]);
    process.env.VIBEFLOW_ACTOR = "Ada";
    try {
      const awake = await fetchNotifications(projectDir, { target: "local" });
      expect(awake.ok).toBe(true);
      if (!awake.ok) return;
      expect(awake.notifications).toHaveLength(1);
    } finally {
      delete process.env.VIBEFLOW_ACTOR;
    }
    // A name with no row is not muted: the row is the only authority.
    process.env.VIBEFLOW_ACTOR = "Nobody";
    try {
      const anonymous = await fetchNotifications(projectDir, { target: "local" });
      expect(anonymous.ok).toBe(true);
    } finally {
      delete process.env.VIBEFLOW_ACTOR;
    }
  });
});

describe("fetchNotifications — long-poll (`wait`)", () => {
  /** A board answer that says a held read ended this way. */
  function heldBody(released: "ready" | "event" | "timeout") {
    return {
      notifications: [],
      nextTs: "2026-11-22T10:00:00.000Z",
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 0,
      filteredCount: 0,
      wait: { boundMs: 20_000, released },
    };
  }

  it("sends `wait` on the v0 read and maps the explicit signal", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    const { fetchImpl, calls } = stubTransport(heldBody("event"));
    const result = await fetchNotifications(projectDir, {
      target: "online",
      since: "2026-11-22T10:00:00.000Z",
      waitMs: 20_000,
      fetchImpl,
    });
    expect(new URL(calls[0]!.url).searchParams.get("wait")).toBe("20000");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.longPoll).toEqual({ boundMs: 20_000, released: "event" });
  });

  it("no `wait` in the answer = an old board, NOT a guess from timing", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    const { fetchImpl } = stubTransport({
      notifications: [],
      nextTs: null,
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 0,
      filteredCount: 0,
    });
    const result = await fetchNotifications(projectDir, {
      target: "online",
      waitMs: 20_000,
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Absent, so the follower keeps its 2 s poll.
    expect(result.longPoll).toBeUndefined();
  });

  it("holds a LOCAL read on the board when one answers", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(localAuth(projectDir));
    const { fetchImpl, calls } = stubTransport(heldBody("timeout"));
    const result = await fetchNotifications(projectDir, {
      target: "local",
      since: "2026-11-22T10:00:00.000Z",
      waitMs: 20_000,
      fetchImpl,
    });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe(NOTIFICATIONS_LOCAL_PATH);
    expect(url.searchParams.get("wait")).toBe("20000");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target).toBe("local");
    expect(result.longPoll).toEqual({ boundMs: 20_000, released: "timeout" });
  });

  it("falls back to the store when no local board is listening", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(localAuth(projectDir));
    seedLog([event({ id: "evt_1" })]);
    const fetchImpl: FetchTransport = async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:3700");
    };
    const result = await fetchNotifications(projectDir, {
      target: "local",
      since: "2026-11-22T09:00:00.000Z",
      waitMs: 20_000,
      fetchImpl,
    });
    // The file is the point of the local store: a follower with no board
    // running keeps reading it, and NO signal means it keeps the 2 s poll.
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notifications.map((e) => e.id)).toEqual(["evt_1"]);
    expect(result.longPoll).toBeUndefined();
  });
});

describe("fetchNotifications — `since` validation", () => {
  it("refuses an unparseable `since` before either backend runs", async () => {
    const { fetchImpl, calls } = stubTransport({ notifications: [] });
    const result = await fetchNotifications(projectDir, {
      target: "online",
      since: "not-a-date",
      fetchImpl,
    });
    expect(result).toEqual({
      ok: false,
      code: "INVALID_SINCE",
      message: INVALID_SINCE_MESSAGE,
    });
    // Nothing was sent upstream with a garbage cursor.
    expect(calls).toHaveLength(0);
  });

  it("refuses it on the local backend too", async () => {
    const result = await fetchNotifications(projectDir, {
      target: "local",
      since: "not-a-date",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("INVALID_SINCE");
  });
});

describe("fetchNotifications — filter serialisation", () => {
  it("repeats the param once per value on the wire, never emitting a blank element", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    const { fetchImpl, calls } = stubTransport({
      notifications: [],
      nextTs: null,
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 0,
      filteredCount: 0,
    });
    const result = await fetchNotifications(projectDir, {
      target: "online",
      filter: {
        actor: ["pi-a", "pi-b"],
        type: ["task.comment", ""],
        taskType: "Research",
      },
      fetchImpl,
    });
    expect(result.ok).toBe(true);
    const url = new URL(calls[0]!.url);
    // OR on the wire: one append per value, in order.
    expect(url.searchParams.getAll("actor")).toEqual(["pi-a", "pi-b"]);
    // The blank element never reaches the board: the dimension is present
    // ONCE (its valid value), with no empty second `type=`.
    expect(url.searchParams.getAll("type")).toEqual(["task.comment"]);
    expect(url.searchParams.get("taskType")).toBe("Research");
  });

  it("maps the board's filteredCount (0 when an old board omits the field)", async () => {
    vi.mocked(resolveProjectAuth).mockResolvedValue(saasAuth());
    const { fetchImpl } = stubTransport({
      notifications: [],
      nextTs: null,
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 1,
      filteredCount: 7,
    });
    const filtered = await fetchNotifications(projectDir, {
      target: "online",
      filter: { actor: "pi-a" },
      fetchImpl,
    });
    expect(filtered.ok).toBe(true);
    if (!filtered.ok) return;
    expect(filtered.filteredCount).toBe(7);

    const { fetchImpl: oldBoard } = stubTransport({
      notifications: [],
      nextTs: null,
      earliestTs: null,
      gap: false,
      truncated: false,
      count: 1,
    });
    const old = await fetchNotifications(projectDir, {
      target: "online",
      filter: { actor: "pi-a" },
      fetchImpl: oldBoard,
    });
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    // An old board applied no subscription at all (unknown params widen),
    // so 0 is the truth rather than a guess.
    expect(old.filteredCount).toBe(0);
  });

  it("filters the direct file read; a taskType matches nothing without local task data", async () => {
    seedLog([
      event({ id: "evt_1", ts: "2026-11-22T10:00:00.000Z" }),
      event({ id: "evt_2", ts: "2026-11-22T10:00:01.000Z", type: "task.comment" }),
    ]);
    const narrow = await fetchNotifications(projectDir, {
      target: "local",
      filter: { type: ["task.comment"] },
    });
    expect(narrow.ok).toBe(true);
    if (!narrow.ok) return;
    expect(narrow.count).toBe(1);
    expect(narrow.filteredCount).toBe(1);

    // This project has no task store content, so the local resolver knows no
    // type — the dimension matches NOTHING (never widens) and says how many
    // events it dropped.
    const byType = await fetchNotifications(projectDir, {
      target: "local",
      filter: { taskType: "Research" },
    });
    expect(byType.ok).toBe(true);
    if (!byType.ok) return;
    expect(byType.count).toBe(0);
    expect(byType.filteredCount).toBe(2);
  });
});
