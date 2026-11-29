/**
 * The shared chat client (deep review #2, S1).
 *
 * Pins the four exports' contracts, and the ONE rule that must never blur:
 * the roster READ is strict (a row with no `subscriberId` is not a follower)
 * while the 409 REFUSAL is loose (`{subscriberId, agent}` only) — feeding a
 * refusal through the strict parse would empty the roster after every
 * refusal and flip the composer to a wrong "no live agent".
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parseRosterRefusal,
  parseSubscriberRows,
  postChatMessage,
  refusalLine,
} from "../chat-client";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const FULL_ROW = {
  subscriberId: "sub-1",
  user: "alice",
  agent: "ci-bot",
  registeredAt: 1,
  lastSeenAt: 2,
  activity: { taskId: "t1", type: "task.comment", at: 3 },
  status: { text: "reviewing PR", at: 4 },
};

function json(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe("parseSubscriberRows — the strict roster read", () => {
  it("accepts a full row, keeping activity and status", () => {
    expect(parseSubscriberRows([FULL_ROW])).toEqual([FULL_ROW]);
  });

  it("drops a row without subscriberId, and any non-array answer", () => {
    const rows = parseSubscriberRows([
      FULL_ROW,
      { ...FULL_ROW, subscriberId: "" },
      { subscriberId: "sub-2", agent: "ci-bot" },
      null,
      "not a row",
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.subscriberId).toBe("sub-1");
    expect(parseSubscriberRows(undefined)).toEqual([]);
    expect(parseSubscriberRows({ subscribers: [FULL_ROW] })).toEqual([]);
  });
});

describe("parseRosterRefusal — the loose 409 roster", () => {
  it("accepts id+agent rows only (the 409 carries no user/registeredAt)", () => {
    const body = {
      error: "no live agent with that subscriberId",
      code: "NO_LIVE_AGENT",
      roster: [{ subscriberId: "sub-9", agent: "ci-bot" }],
    };
    expect(parseRosterRefusal(body)).toEqual([
      { subscriberId: "sub-9", agent: "ci-bot" },
    ]);
  });

  it("reads details.roster too, and answers null when there is none", () => {
    expect(
      parseRosterRefusal({ code: "NO_LIVE_AGENT", details: { roster: [] } }),
    ).toEqual([]);
    expect(parseRosterRefusal({ code: "RATE_LIMITED" })).toBeNull();
    expect(parseRosterRefusal(null)).toBeNull();
  });
});

describe("refusalLine", () => {
  it("labels a known code, with the server's sentence appended", () => {
    expect(refusalLine("RATE_LIMITED", "one message per 5 seconds")).toBe(
      "rate limited — one message per 5 seconds: one message per 5 seconds",
    );
  });

  it("falls back to the server's sentence, then the raw code", () => {
    expect(refusalLine("WEIRD_CODE", "something went wrong")).toBe(
      "something went wrong",
    );
    expect(refusalLine("WEIRD_CODE", "")).toBe("WEIRD_CODE");
  });
});

describe("postChatMessage", () => {
  const payload = { taskId: "t1", subscriberId: "sub-1", text: "hello" };

  it("answers {ok:true} on a stored send, POSTing the addressed body", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        json({ success: true }, 200),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      postChatMessage("/api/notifications", { "x-scope": "b" }, payload),
    ).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("/api/notifications/message");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(payload);
  });

  it("extracts the envelope from both shapes (top level and details)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            code: "NO_LIVE_AGENT",
            error: "gone",
            roster: [{ subscriberId: "sub-9", agent: "ci-bot" }],
          },
          409,
        ),
      ),
    );
    await expect(postChatMessage("/e", undefined, payload)).resolves.toEqual({
      ok: false,
      code: "NO_LIVE_AGENT",
      message: "gone",
      retryAfterMs: 0,
      roster: [{ subscriberId: "sub-9", agent: "ci-bot" }],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            code: "RATE_LIMITED",
            error: "slow down",
            details: { retryAfterMs: 1_500 },
          },
          429,
        ),
      ),
    );
    await expect(postChatMessage("/e", undefined, payload)).resolves.toEqual({
      ok: false,
      code: "RATE_LIMITED",
      message: "slow down",
      retryAfterMs: 1_500,
      roster: null,
    });
  });

  it("never throws: a dead route is an ordinary refusal with no code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const result = await postChatMessage("/e", undefined, payload);
    expect(result).toEqual({
      ok: false,
      code: "",
      message: "couldn't send — the message route did not answer",
      retryAfterMs: 0,
      roster: null,
    });
  });
});
