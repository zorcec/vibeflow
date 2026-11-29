// @vitest-environment jsdom
/**
 * Task-scoped chat drawer (mock #3, ticket bu7y0yk3zrxwue7od8jcgtrz).
 *
 * Pins the drawer's contract as the plan states it:
 * - an EMPTY roster disables the composer and says "no live agent" — a chat
 *   that cannot deliver never shows as live;
 * - mixed actors render both sides (me vs agent by actor/agent);
 * - a repeated event id appends ONCE (inclusive `since`, history/stream
 *   overlap, a `task.comment` echo carrying the same comment id — one
 *   bubble per comment id);
 * - a no-`wait` answer schedules the 10 s poll (older board fallback);
 * - a 409 NO_LIVE_AGENT keeps the draft and shows the inline system line
 *   (same for RATE_LIMITED / INVALID_MESSAGE);
 * - unmount ⇒ ZERO further requests over six intervals (the loop dies with
 *   the drawer);
 * - client guard: an over-length draft disables send, a successful send
 *   clears the draft into the visible 5 s cooldown (server stays authority).
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import {
  AgentChatDrawer,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_POLL_INTERVAL_MS,
} from "../AgentChatDrawer";

const FEED = "/api/notifications";
const SUBSCRIBERS = "/api/notifications/subscribers";
const TASK = "1".repeat(30);

interface World {
  roster: unknown;
  /** Feed answers in call order; the LAST one is reused for later polls. */
  feeds: Array<Record<string, unknown>>;
  post?: (body: Record<string, unknown>) => { status: number; body: unknown };
}

function json(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function installFetch(world: World) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/subscribers")) return json(world.roster);
    if (init?.method === "POST") {
      const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
      const answer = world.post?.(parsed) ?? { status: 500, body: {} };
      return json(answer.body, answer.status);
    }
    const body =
      world.feeds.length > 1 ? world.feeds.shift()! : world.feeds[0] ?? {};
    return json(body);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const ONE_AGENT = {
  total: 1,
  subscribers: [
    {
      subscriberId: "sub-1",
      agent: "agent-x",
      user: "Alice",
      registeredAt: 1,
      lastSeenAt: 2,
    },
  ],
};

const EMPTY_ROSTER = { total: 0, subscribers: [] };

function comment(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    ts: "2026-11-28T10:00:00.000Z",
    type: "task.comment",
    taskId: TASK,
    actor: "board",
    to: { commentId: `c-${id}` },
    ...overrides,
  };
}

/** Drain microtask chains (effects + mocked fetch) without touching timers. */
async function flush(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

function drawer(overrides: Partial<React.ComponentProps<typeof AgentChatDrawer>> = {}) {
  return (
    <AgentChatDrawer
      endpoint={FEED}
      subscribersEndpoint={SUBSCRIBERS}
      taskId={TASK}
      {...overrides}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("AgentChatDrawer — roster", () => {
  it("an empty roster disables the composer and says no live agent", async () => {
    installFetch({
      roster: EMPTY_ROSTER,
      feeds: [{ notifications: [], nextTs: null }],
    });
    render(drawer());
    expect(await screen.findByText(/no live agent/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Message the agent")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});

describe("AgentChatDrawer — history and sides", () => {
  it("mixed actors render both sides, oldest to newest", async () => {
    installFetch({
      roster: ONE_AGENT,
      feeds: [
        {
          notifications: [
            comment("evt_me", {
              actor: "board",
              to: { commentId: "c-1", text: "from me" },
            }),
            comment("evt_agent", {
              ts: "2026-11-28T10:01:00.000Z",
              actor: "agent-x",
              agent: "pi-9",
              to: { commentId: "c-2", text: "done, patched" },
            }),
          ],
          nextTs: "2026-11-28T10:01:00.000Z",
        },
        { notifications: [], nextTs: "2026-11-28T10:01:00.000Z" },
      ],
    });
    render(drawer());
    const lines = await screen.findAllByTestId("chat-line");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveAttribute("data-side", "me");
    expect(lines[0]).toHaveTextContent("from me");
    expect(lines[1]).toHaveAttribute("data-side", "agent");
    expect(lines[1]).toHaveTextContent("done, patched");
    // The open drawer's stream asked the feed with the chat narrowing.
    const streamUrl = String(vi.mocked(fetch).mock.calls[1][0]);
    expect(streamUrl).toContain(`taskId=${TASK}`);
    expect(streamUrl).toContain("type=task.comment");
  });

  it("a repeated event id appends once (history ∩ stream ∩ a comment echo)", async () => {
    installFetch({
      roster: ONE_AGENT,
      feeds: [
        {
          notifications: [comment("evt_1")],
          nextTs: "2026-11-28T10:00:00.000Z",
        },
        {
          // boundary repeat of evt_1, a NEW event, and a `task.comment` echo
          // of the comment already rendered — another transport's view of
          // the SAME stored comment, carrying its `to.commentId` (S3: only
          // `task.comment` feed events count).
          notifications: [
            comment("evt_1"),
            comment("evt_2", {
              ts: "2026-11-28T10:02:00.000Z",
              to: { commentId: "c-2", text: "second" },
            }),
            comment("evt_3", {
              ts: "2026-11-28T10:02:30.000Z",
              to: {
                commentId: "c-evt_1",
                text: "echo of the first comment",
              },
            }),
          ],
          nextTs: "2026-11-28T10:02:30.000Z",
          wait: { boundMs: 25000, released: "timeout" },
        },
        { notifications: [], nextTs: "2026-11-28T10:02:30.000Z" },
      ],
    });
    render(drawer());
    await flush();
    // evt_1's line keys on commentId c-evt_1 — the boundary repeat AND the
    // echo of the SAME comment share that key and must not become
    // second/third bubbles; evt_2 keys on its own comment id and lands once.
    const lines = screen.getAllByTestId("chat-line");
    expect(lines).toHaveLength(2);
    expect(
      screen.queryByText(/echo of the first comment/),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("commented")).toHaveLength(1);
  });
});

describe("AgentChatDrawer — stream fallback and teardown", () => {
  it("a no-wait answer schedules the 10s poll", async () => {
    vi.useFakeTimers();
    const fetchMock = installFetch({
      roster: ONE_AGENT,
      feeds: [{ notifications: [], nextTs: null }],
    });
    render(drawer());
    await flush();
    // roster read + history + first stream ask, then the answer carried no
    // `wait` object — the next ask is scheduled, not immediate.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => {
      vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS - 1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("a released:ready answer on an unchanged cursor falls back to the 10 s poll (no request storm)", async () => {
    vi.useFakeTimers();
    // The filtered read pins `nextTs` behind the oldest DROPPED event while
    // returning newer matched events, so this answer repeats FOREVER: the
    // same cursor, the same already-ingested boundary comment, always
    // `released:"ready"`. `ready` means "answered at once" — never "re-ask
    // at once" (the CLI follower guards the same way, packages/cli
    // src/index.ts: `held = longPoll && released !== "ready"`).
    const STAMP = "2026-11-28T10:00:00.000Z";
    const STORM_LIMIT = 40;
    let feedCalls = 0;
    const feedAnswer = {
      notifications: [comment("evt_boundary")],
      nextTs: STAMP,
      wait: { boundMs: 25_000, released: "ready" },
    };
    const fn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/subscribers")) return json(ONE_AGENT);
      feedCalls += 1;
      if (feedCalls > STORM_LIMIT) {
        // Loud stop instead of a hang: the loop dies, the count below fails.
        throw new Error(`request storm: ${feedCalls} feed reads`);
      }
      return json(feedAnswer);
    });
    vi.stubGlobal("fetch", fn);
    render(drawer());
    await flush(20);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("unmount stops the loop — zero requests over six intervals", async () => {
    vi.useFakeTimers();
    const fetchMock = installFetch({
      roster: ONE_AGENT,
      feeds: [{ notifications: [], nextTs: null }],
    });
    const { unmount } = render(drawer());
    await flush();
    const before = fetchMock.mock.calls.length;
    expect(before).toBeGreaterThanOrEqual(3);
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(CHAT_POLL_INTERVAL_MS * 6);
    });
    expect(fetchMock).toHaveBeenCalledTimes(before);
  });
});

describe("AgentChatDrawer — composer", () => {
  it.each([
    ["NO_LIVE_AGENT", 409],
    ["RATE_LIMITED", 429],
    ["INVALID_MESSAGE", 400],
  ])("a %s refusal shows the inline system line and keeps the draft", async (
    code,
    status,
  ) => {
    installFetch({
      roster: ONE_AGENT,
      feeds: [
        { notifications: [], nextTs: null },
        { notifications: [], nextTs: null },
      ],
      post: () => ({
        status,
        body: { code, error: `${code} server message` },
      }),
    });
    render(drawer());
    const textarea = await screen.findByLabelText("Message the agent");
    fireEvent.change(textarea, { target: { value: "please look" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const line = await screen.findByTestId("chat-system-line");
    expect(line).toHaveAttribute("data-code", code);
    expect(line).toHaveTextContent(code);
    // Nothing typed is thrown away by a refusal.
    expect(screen.getByLabelText("Message the agent")).toHaveValue(
      "please look",
    );
  });

  it("guards 1-500 client-side and cools down visibly after a successful send", async () => {
    installFetch({
      roster: ONE_AGENT,
      feeds: [
        { notifications: [], nextTs: null },
        { notifications: [], nextTs: null },
      ],
      post: () => ({ status: 200, body: { ok: true } }),
    });
    render(drawer());
    const textarea = await screen.findByLabelText("Message the agent");
    fireEvent.change(textarea, {
      target: { value: "x".repeat(CHAT_MESSAGE_MAX_LENGTH + 1) },
    });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByTestId("dp-chat-too-long")).toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: "hello agent" } });
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeEnabled();
    await act(async () => {
      fireEvent.click(send);
    });
    await flush();
    // Stored server-side: the draft clears into the visible cooldown — and
    // no optimistic bubble appears (the empty state must still be there).
    expect(screen.getByLabelText("Message the agent")).toHaveValue("");
    expect(screen.getByRole("button", { name: /\d+ s/ })).toBeDisabled();
    expect(screen.queryByTestId("chat-line")).not.toBeInTheDocument();
  });

  it("two Send clicks in one tick send exactly ONE POST and no system line", async () => {
    // The POST resolves on the SECOND microtask, so the second click lands
    // while the first send is still in flight — a state guard would only
    // apply after a re-render and would let it through.
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/subscribers")) return json(ONE_AGENT);
      if (init?.method === "POST") {
        await Promise.resolve();
        await Promise.resolve();
        return json({ ok: true }, 200);
      }
      return json({ notifications: [], nextTs: null });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(drawer());
    const textarea = await screen.findByLabelText("Message the agent");
    fireEvent.change(textarea, { target: { value: "hello agent" } });
    const send = screen.getByRole("button", { name: "Send" });

    await act(async () => {
      fireEvent.click(send);
      fireEvent.click(send);
    });

    const posts = fetchMock.mock.calls.filter(
      ([, init]) => init?.method === "POST",
    );
    expect(posts).toHaveLength(1);
    expect(screen.queryByTestId("chat-system-line")).not.toBeInTheDocument();
    // The one admitted send still clears the draft into its cooldown.
    expect(screen.getByLabelText("Message the agent")).toHaveValue("");
  });

  it("a successful send pokes the stream exactly once for its echo — never a second concurrent read", async () => {
    vi.useFakeTimers();
    // The P0 world: every answer is `ready` on an unchanged cursor, so the
    // storm rule parks the loop on the 10 s poll. An empty chat's echo would
    // otherwise wait out that poll — the send pokes it instead.
    const fetchMock = installFetch({
      roster: ONE_AGENT,
      feeds: [
        {
          notifications: [],
          nextTs: null,
          wait: { boundMs: 25_000, released: "ready" },
        },
      ],
      post: () => ({ status: 200, body: { ok: true } }),
    });
    render(drawer());
    await flush(10);
    // roster + history + the stream ask that answered `ready` and now waits.
    const quiet = fetchMock.mock.calls.length;
    expect(quiet).toBe(3);

    // Fake timers: no findBy (it polls through the clock) — the roster is
    // already in after the flush above.
    const textarea = screen.getByLabelText("Message the agent");
    fireEvent.change(textarea, { target: { value: "hello agent" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await flush();
    // the POST itself + ONE poked read (the echo's chance to land now).
    expect(fetchMock.mock.calls.length).toBe(quiet + 2);
    // …and the loop settles straight back onto the poll: the storm rule is
    // never relaxed to make the echo arrive.
    await flush(20);
    expect(fetchMock.mock.calls.length).toBe(quiet + 2);
  });
});
